/** Naming a discovery (blueprint A8, M4 D3): the rules of the name and of the text entry, pure. A name is up to 16 of
 *  letters (shown in capitals), digits, spaces and hyphens, with no space at the start, none doubled, and none at the
 *  end once confirmed. The entry never reads the flight's keys: the menu hands it every key while it is open. */
export const NAME_MAX = 16;

/** The characters a name may hold, as one test. */
const ALLOWED = /^[A-Z0-9 -]$/;

/** The name a text makes: capitals, anything not allowed dropped, spaces collapsed and trimmed, cut at NAME_MAX. */
export function cleanName(text: unknown): string {
  if (typeof text !== 'string') return '';
  let out = '';
  for (const c of text.toUpperCase()) {
    if (!ALLOWED.test(c)) continue;
    if (c === ' ' && (out === '' || out.endsWith(' '))) continue;
    if (out.length >= NAME_MAX) break;
    out += c;
  }
  return out.trimEnd();
}

/** One key typed into the entry: the buffer after it. Backspace removes the last character; a character that is not
 *  allowed, a space at the start or a second one in a row, and anything past NAME_MAX change nothing. */
export function typeInto(buf: string, key: string): string {
  if (key === 'Backspace') return buf.slice(0, -1);
  if (key.length !== 1) return buf;
  const c = key.toUpperCase();
  if (!ALLOWED.test(c) || buf.length >= NAME_MAX) return buf;
  if (c === ' ' && (buf === '' || buf.endsWith(' '))) return buf;
  return buf + c;
}

/** The character a key stands for when the page gave no `key` (tests; a layout the code gives): letters, digits, the
 *  space and the minus; '' for the rest. */
export function charOfCode(code: string): string {
  const m = /^(?:Key([A-Z])|Digit(\d)|Numpad(\d))$/.exec(code);
  if (m) return m[1] ?? m[2] ?? m[3];
  return code === 'Space' ? ' ' : code === 'Minus' || code === 'NumpadSubtract' ? '-' : '';
}

/** The key as the entry reads it: `key` (KeyboardEvent.key) when it is one character or Backspace, else by `code`. */
export function entryKey(code: string, key = ''): string {
  if (code === 'Backspace' || key === 'Backspace') return 'Backspace';
  return key.length === 1 ? key : charOfCode(code);
}

/** The store of names: "<system>:<scan key>" to the name. */
export const nameId = (system: number, key: number): string => `${system}:${key}`;
