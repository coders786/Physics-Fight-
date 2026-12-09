import { FONTS, PALETTE } from './theme.js';

/**
 * CONTROLS CONFIG — dual-player simultaneous keyboard bindings.
 *
 * Bindings are stored by physical `event.code` (KeyW, ArrowUp, ShiftRight...)
 * so keyboard layout and left/right modifiers stay unambiguous.
 *
 * localStorage persistence is optional-safe: in sandboxed/private contexts the
 * storage object can throw, so every access is guarded.
 */

const STORAGE_KEY = 'physicsFight.controls.v1';

/** Canonical action list, shared with ControlsScene + HUD. */
export const ACTIONS = Object.freeze([
  { id: 'jump', label: 'Jump' },
  { id: 'left', label: 'Move Left' },
  { id: 'right', label: 'Move Right' },
  { id: 'aimDown', label: 'Aim Down' },
  { id: 'fire', label: 'Fire' },
  { id: 'dash', label: 'Dash' },
]);

export const DEFAULT_BINDINGS = Object.freeze({
  1: Object.freeze({
    jump: 'KeyW',
    left: 'KeyA',
    right: 'KeyD',
    aimDown: 'KeyS',
    fire: 'KeyF',
    dash: 'KeyQ',
  }),
  2: Object.freeze({
    jump: 'ArrowUp',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    aimDown: 'ArrowDown',
    fire: 'Enter',
    dash: 'ShiftRight',
  }),
});

/** Keys that must never scroll or trigger focused UI. */
export const CAPTURE_CODES = Object.freeze([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'Enter',
  'ShiftLeft',
  'ShiftRight',
  'Slash',
  'Numpad0',
  'Tab',
]);

/** Codes a player may bind. Rejects Escape/F-keys/browser shortcuts. */
export const BINDABLE_CODE = /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Space|Enter|Slash|Semicolon|Quote|Comma|Period|Backslash|Bracket(Left|Right)|Minus|Equal|Backquote)$/;


/**
 * DOM `event.code` → legacy keyCode map.
 *
 * Phaser 4's `KeyCodes` table only accepts key NAMES ("D", "ARROW_UP"), not
 * `event.code` values ("KeyD", "ArrowUp"). The game stores physical codes (the
 * spec's anti-ghosting requirement), so this table bridges the two and is the
 * single translation point for InputManager.
 */
export const CODE_TO_KEYCODE = Object.freeze({
  KeyA: 65, KeyB: 66, KeyC: 67, KeyD: 68, KeyE: 69, KeyF: 70, KeyG: 71, KeyH: 72,
  KeyI: 73, KeyJ: 74, KeyK: 75, KeyL: 76, KeyM: 77, KeyN: 78, KeyO: 79, KeyP: 80,
  KeyQ: 81, KeyR: 82, KeyS: 83, KeyT: 84, KeyU: 85, KeyV: 86, KeyW: 87, KeyX: 88,
  KeyY: 89, KeyZ: 90,
  Digit0: 48, Digit1: 49, Digit2: 50, Digit3: 51, Digit4: 52, Digit5: 53,
  Digit6: 54, Digit7: 55, Digit8: 56, Digit9: 57,
  Numpad0: 96, Numpad1: 97, Numpad2: 98, Numpad3: 99, Numpad4: 100,
  Numpad5: 101, Numpad6: 102, Numpad7: 103, Numpad8: 104, Numpad9: 105,
  NumpadMultiply: 106, NumpadAdd: 107, NumpadSubtract: 109, NumpadDecimal: 110,
  NumpadDivide: 111, NumpadEnter: 13,
  ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
  ShiftLeft: 16, ShiftRight: 16, ControlLeft: 17, ControlRight: 17,
  AltLeft: 18, AltRight: 18, MetaLeft: 91, MetaRight: 92,
  Space: 32, Enter: 13, Escape: 27, Tab: 9, Backspace: 8, CapsLock: 20,
  Slash: 191, Backslash: 220, Semicolon: 186, Quote: 222, Comma: 188,
  Period: 190, Minus: 189, Equal: 187, Backquote: 192,
  BracketLeft: 219, BracketRight: 221,
});

/** Resolve a DOM code to a Phaser keyCode, or null if unsupported. */
export function codeToKeyCode(code) {
  return CODE_TO_KEYCODE[code] ?? null;
}

/**
 * Human-readable keycap label. Uses a text-passing-safe mapping; unknown codes
 * fall back to a compact form of the code itself.
 */
export function codeToLabel(code) {
  if (!code) return '—';
  const map = {
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'ENTER',
    NumpadEnter: 'NUM ↵',
    ShiftLeft: 'L SHIFT',
    ShiftRight: 'R SHIFT',
    ControlLeft: 'L CTRL',
    ControlRight: 'R CTRL',
    AltLeft: 'L ALT',
    AltRight: 'R ALT',
    Space: 'SPACE',
    Slash: '/',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Minus: '-',
    Equal: '=',
    Backquote: '`',
    BracketLeft: '[',
    BracketRight: ']',
    Numpad0: 'NUM 0',
    Numpad1: 'NUM 1',
    Numpad2: 'NUM 2',
    Numpad3: 'NUM 3',
  };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return `NUM ${code.slice(6)}`;
  return code.toUpperCase();
}

/**
 * Whether a physical code is a reasonable "hold to move/fire" binding.
 * Modifier-only keys are allowed (spec supports ShiftRight dash), but they are
 * flagged so ControlsScene can show a hint about laptop ghosting.
 */
export function isModifierCode(code) {
  return /^(Shift|Control|Alt)(Left|Right)$/.test(code);
}

/** Tiny storage wrapper that never throws. */
const safeStorage = {
  get(key) {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage unavailable — keep in-memory only */
    }
  },
  remove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* no-op */
    }
  },
};

function sanitizeBindings(raw) {
  const out = {
    1: { ...DEFAULT_BINDINGS[1] },
    2: { ...DEFAULT_BINDINGS[2] },
  };
  if (!raw || typeof raw !== 'object') return out;
  for (const playerId of [1, 2]) {
    const src = raw[playerId];
    if (!src || typeof src !== 'object') continue;
    for (const { id } of ACTIONS) {
      const code = src[id];
      if (typeof code === 'string' && BINDABLE_CODE.test(code)) {
        out[playerId][id] = code;
      }
    }
  }
  // If both players share an identical code on the same action the second one
  // keeps its default to avoid a permanently stuck fighter.
  for (const { id } of ACTIONS) {
    if (out[1][id] === out[2][id]) {
      out[2][id] = DEFAULT_BINDINGS[2][id] === out[1][id] ? undefined : DEFAULT_BINDINGS[2][id];
      if (!out[2][id]) out[2][id] = DEFAULT_BINDINGS[2][id];
    }
  }
  return out;
}

/** In-memory live bindings object, mutated by ControlsScene. */
let bindings = sanitizeBindings(null);
let loaded = false;

export function loadBindings() {
  if (!loaded) {
    const stored = safeStorage.get(STORAGE_KEY);
    if (stored) {
      try {
        bindings = sanitizeBindings(JSON.parse(stored));
      } catch {
        bindings = sanitizeBindings(null);
      }
    }
    loaded = true;
  }
  return bindings;
}

export function getBindings() {
  return loadBindings();
}

export function setBinding(playerId, actionId, code) {
  loadBindings();
  if (!bindings[playerId]) return false;
  bindings[playerId][actionId] = code;
  persistBindings();
  return true;
}

export function resetBindings() {
  bindings = {
    1: { ...DEFAULT_BINDINGS[1] },
    2: { ...DEFAULT_BINDINGS[2] },
  };
  persistBindings();
  return bindings;
}

export function persistBindings() {
  safeStorage.set(STORAGE_KEY, JSON.stringify(bindings));
}

/**
 * Returns the player/action a code is already bound to, or null.
 * Used by ControlsScene to reject duplicates with an amber warning.
 */
export function findBindingConflict(playerId, actionId, code) {
  loadBindings();
  for (const pid of [1, 2]) {
    for (const { id } of ACTIONS) {
      if (pid === playerId && id === actionId) continue;
      if (bindings[pid][id] === code) {
        return { playerId: pid, actionId: id };
      }
    }
  }
  return null;
}

export function actionLabel(actionId) {
  return ACTIONS.find((a) => a.id === actionId)?.label ?? actionId;
}

/** Shared keycap visual constants so Controls + HUD stay consistent. */
export const KEYCAP_STYLE = Object.freeze({
  width: 84,
  height: 34,
  fill: PALETTE.SLATE_PANEL,
  stroke: PALETTE.SLATE_EDGE,
  text: '#DCE8E8',
  font: `700 17px ${FONTS.display}`,
  letterSpacing: '0.06em',
});
