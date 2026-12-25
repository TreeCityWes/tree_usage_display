/**
 * The first-run setup code as people type and paste it (ABCD-EFGH). The server
 * makes and checks it in admin-auth.ts; this is only the page's side.
 */

export const SETUP_CODE_LENGTH = 8;
/** The server's alphabet: no 0/O, 1/I/L, which look alike. A test keeps the two equal. */
export const SETUP_CODE_CHARS = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

const GROUP = `[${SETUP_CODE_CHARS}]{4}`;
/** The code inside a pasted log line, which has other letters around it. */
const IN_TEXT = new RegExp(`(?:^|[^A-Z0-9])(${GROUP})-(${GROUP})(?![A-Z0-9])`);

/** What was typed or pasted, as up to 8 code characters. */
export function readSetupCode(text: string): string {
  const upper = text.toUpperCase();
  const found = IN_TEXT.exec(upper);
  if (found) return found[1] + found[2];
  return [...upper].filter((c) => SETUP_CODE_CHARS.includes(c)).join("").slice(0, SETUP_CODE_LENGTH);
}

/** A letter or digit was typed that no code contains, so it was left out. */
export function hasImpossibleCodeChar(text: string): boolean {
  const upper = text.toUpperCase();
  return !IN_TEXT.test(upper) && /[01OIL]/.test(upper);
}
