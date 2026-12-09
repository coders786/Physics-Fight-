#!/usr/bin/env node
/**
 * IMPORT HYGIENE CHECK
 *
 * Guards the two rules that repeatedly broke the build during development:
 *
 *  1. No Arcade Physics. Every body, terrain strip, projectile and constraint in
 *     this game runs on Matter. A stray `physics: { default: 'arcade' }` or an
 *     `arcadePhysics` reference silently spawns a second, incompatible world.
 *
 *  2. No Phaser 3 APIs that Phaser 4 removed. These throw at runtime rather than
 *     at import time, so a build stays green while the game falls apart.
 *
 * It also verifies that every relative import resolves to a real file, which
 * catches the "renamed a module, forgot a caller" class of error before Vite
 * does it at runtime with a less obvious message.
 *
 * Usage: npm run lint      (exit code 1 on any violation)
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

/** Phaser 3 APIs that do not exist in Phaser 4. */
const FORBIDDEN_APIS = [
  { pattern: /\bpreFX\b/, message: 'preFX was removed in Phaser 4 (use Filters)' },
  { pattern: /\bpostFX\b/, message: 'postFX was removed in Phaser 4 (use Filters)' },
  { pattern: /\bnew\s+Phaser\.BitmapMask\b/, message: 'BitmapMask is unavailable in Phaser 4' },
  { pattern: /\bPhaser\.Geom\.Point\b/, message: 'Phaser.Geom.Point was removed in Phaser 4' },
  { pattern: /\bextends\s+Phaser\.Render\.WebGL\.WebGLPipeline\b/, message: 'custom WebGLPipeline subclasses are unsupported in Phaser 4' },
  { pattern: /\bwindow\.Phaser\b/, message: 'use the ES module import, not the window global' },
  { pattern: /phaser-arcade-physics/, message: 'never bundle the arcade-physics build' },
];

/** Signals that Arcade Physics has crept in. */
const FORBIDDEN_PHYSICS = [
  { pattern: /default:\s*['"]arcade['"]/, message: "physics.default must be 'matter'" },
  { pattern: /\barcadePhysics\b/, message: 'Arcade Physics must not be used' },
  { pattern: /\bthis\.physics\.add\.(sprite|existing|staticGroup|group)\b/, message: 'Arcade Physics factory call detected' },
];

/**
 * Strip comments while preserving character offsets, so line numbers stay
 * accurate. Comments legitimately discuss removed APIs ("replaces v3's preFX"),
 * and flagging documentation would make this check unusable.
 */
function stripComments(source) {
  const out = source.split('');
  let i = 0;
  const len = source.length;
  let inLine = false;
  let inBlock = false;
  let inString = null;

  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    const prev = source[i - 1];

    if (inLine) {
      if (ch === '\n') inLine = false;
      else out[i] = ' ';
      i += 1;
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') {
        out[i] = ' ';
        out[i + 1] = ' ';
        inBlock = false;
        i += 2;
        continue;
      }
      if (ch !== '\n') out[i] = ' ';
      i += 1;
      continue;
    }
    if (inString) {
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLine = true;
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      i += 1;
      continue;
    }
    void prev;
    i += 1;
  }
  return out.join('');
}

/** Recursively collect .js files under a directory. */
async function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.isFile() && entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/** Pull every static import / dynamic import path out of a source file. */
function extractImports(source) {
  const specs = [];
  const patterns = [
    /\bimport\s+[^'"]*?from\s*['"]([^'"]+)['"]/g,
    /\bimport\s*['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    let match;
    while ((match = re.exec(source)) !== null) specs.push(match[1]);
  }
  return specs;
}

async function fileExists(path) {
  try {
    const info = await stat(path);
    return info.isFile();
  } catch {
    return false;
  }
}

/**
 * Resolve a relative specifier the way Vite does: exact file, then `.js`,
 * `.mjs`, then a directory index.
 */
async function resolveSpecifier(fromFile, spec) {
  const base = resolve(dirname(fromFile), spec);
  const candidates = [base, `${base}.js`, `${base}.mjs`, join(base, 'index.js')];
  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }
  return null;
}

async function main() {
  const files = await walk(SRC);
  if (files.length === 0) {
    console.error('check-imports: no source files found under src/');
    process.exit(1);
  }

  const problems = [];

  for (const file of files) {
    const rel = relative(ROOT, file);
    const raw = await readFile(file, 'utf8');
    // Match against code only; comments are documentation, not violations.
    const source = stripComments(raw);

    // ---- Forbidden API / physics patterns -----------------------------
    for (const { pattern, message } of [...FORBIDDEN_APIS, ...FORBIDDEN_PHYSICS]) {
      const match = pattern.exec(source);
      if (!match) continue;
      const line = source.slice(0, match.index).split('\n').length;
      problems.push(`${rel}:${line}  ${message}`);
    }

    // ---- Relative imports must resolve --------------------------------
    for (const spec of extractImports(raw)) {
      if (!spec.startsWith('.')) continue; // bare specifiers are npm packages
      const resolved = await resolveSpecifier(file, spec);
      if (!resolved) {
        problems.push(`${rel}  unresolved import  "${spec}"`);
        continue;
      }
      // Importing outside src/ is almost always a path mistake.
      if (!resolved.startsWith(SRC)) {
        problems.push(`${rel}  import escapes src/  "${spec}"`);
      }
    }
  }

  // ---- Report ---------------------------------------------------------
  if (problems.length === 0) {
    console.log(`check-imports: OK — ${files.length} files, no forbidden APIs, all imports resolve.`);
    return;
  }

  console.error(`check-imports: ${problems.length} problem(s) found:\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('');
  process.exit(1);
}

main().catch((error) => {
  console.error('check-imports failed:', error);
  process.exit(1);
});
