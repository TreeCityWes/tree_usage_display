/**
 * A rough guess at how hard a password is to guess, from what can be seen in
 * it: length, variety, and the patterns guessers try first. It cannot know
 * whether the password was used elsewhere or leaked, and the page says so.
 */

export type Strength = {
  /** 0 too short, 1 weak, 2 fair, 3 good, 4 strong. */
  level: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
  /** The one thing that would help most. */
  advice: string;
};

/** Words and runs that guessers try first; found anywhere, each counts as about one character. */
const COMMON =
  /password|passwort|passw0rd|letmein|welcome|admin|monitor|usage|qwerty|qwertz|azerty|asdf|zxcv|iloveyou|dragon|monkey|football|baseball|sunshine|princess|master|login|secret|abc123|changeme|default|server|(?:19|20)\d\d/g;

/** Bits that each level starts at. A sign-in here allows a handful of guesses an hour, so these are for a stolen file. */
const LEVELS = [36, 52, 68] as const;

/** True when `c` carries on from the two characters before it: aaa, abc, 321. */
function continuesRun(chars: readonly string[], i: number): boolean {
  if (i < 2) return false;
  const [a, b, c] = [chars[i - 2], chars[i - 1], chars[i]].map((ch) => ch.codePointAt(0)!);
  return c - b === b - a && Math.abs(c - b) <= 1;
}

export function guessBits(password: string): number {
  // Undo the swaps everyone knows before looking for common words.
  const plain = password.toLowerCase().replace(/[@4]/g, "a").replace(/3/g, "e").replace(/\$/g, "s").replace(/!/g, "i");
  const words = (text: string) => (text.match(COMMON) ?? []).reduce((n, word) => n + word.length - 1, 0);
  const inWords = Math.max(words(password.toLowerCase()), words(plain));

  const chars = [...password];
  const inRuns = chars.filter((_, i) => continuesRun(chars, i)).length;
  // A repeated chunk (abcxabcx) is worth little more than writing it once.
  const repeated = /^(.{2,}?)\1+$/u.exec(password);
  const length = repeated ? [...repeated[1]].length + 1 : Math.max(1, chars.length - Math.max(inWords, inRuns));

  // Only letters: read it as words, which hold far less than random letters would.
  if (/^[\p{L}\s._-]+$/u.test(password)) {
    const count = password.split(/[\s._-]+/).filter(Boolean).length;
    return count > 1 ? Math.min(count * 13, length * 2.4) : length * 2.4;
  }

  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[^A-Za-z0-9]/.test(password)) pool += 20;
  // Real passwords are not random characters either.
  const perChar = Math.log2(Math.max(pool, 2)) * 0.8;
  return length * perChar;
}

export function passwordStrength(password: string, min: number): Strength {
  const missing = min - password.length;
  if (missing > 0) {
    return { level: 0, label: "Too short", advice: password ? `${missing} more character${missing === 1 ? "" : "s"} needed.` : `Use at least ${min} characters.` };
  }
  const bits = guessBits(password);
  if (bits < LEVELS[0]) return { level: 1, label: "Weak", advice: "Easy to guess. Add another word or two." };
  if (bits < LEVELS[1]) return { level: 2, label: "Fair", advice: "Longer is better. One more word would help." };
  if (bits < LEVELS[2]) return { level: 3, label: "Good", advice: "Hard to guess, if you use it nowhere else." };
  return { level: 4, label: "Strong", advice: "Very hard to guess, if you use it nowhere else." };
}
