/**
 * Password policy for Change / First-login / Forgot password. The backend
 * (`PasswordPolicy.cs`) enforces the same rules; this gives instant feedback.
 * Login never uses it and never reveals it.
 */

export const PASSWORD_RULES =
  '8-64 characters with an uppercase letter, a lowercase letter, a number and a special character. ' +
  'No common passwords (Pass@123, Admin@123, User@123) and no username.';

/** The one message shown for any wrong username or password. */
export const LOGIN_FAILURE_MESSAGE = 'Wrong credentials.';

const BLOCKED_WORDS = [
  'password', 'passw0rd', 'pass', 'passcode', 'admin', 'administrator', 'user', 'username', 'welcome',
  'qwerty', 'qwertyuiop', 'asdf', 'asdfgh', 'zxcvbn', 'letmein', 'login', 'test', 'testing', 'guest',
  'changeme', 'default', 'health', 'health360', 'alphonsol', 'abc', 'abcd', 'abcde', 'secret', 'master',
  'india', 'dc', 'diagnostic',
];

const LEET: Record<string, string> = { '@': 'a', $: 's', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '!': 'i' };

function isCommon(password: string): boolean {
  const raw = password.toLowerCase();
  const leet = raw
    .split('')
    .map((c) => LEET[c] ?? c)
    .join('');
  for (const candidate of [raw, leet]) {
    const letters = candidate.replace(/[^a-z]/g, '');
    if (letters.length === 0) return true;
    if (BLOCKED_WORDS.some((w) => letters === w || letters.startsWith(w) || letters.endsWith(w))) return true;
  }
  return false;
}

function hasSequence(password: string): boolean {
  const p = password.toLowerCase();
  const alnum = (c: string) => /[a-z0-9]/.test(c);
  for (let i = 0; i + 3 < p.length; i++) {
    let up = true;
    let down = true;
    for (let j = 0; j < 3; j++) {
      const a = p[i + j];
      const b = p[i + j + 1];
      if (!alnum(a) || !alnum(b)) {
        up = false;
        down = false;
        break;
      }
      if (b.charCodeAt(0) - a.charCodeAt(0) !== 1) up = false;
      if (a.charCodeAt(0) - b.charCodeAt(0) !== 1) down = false;
    }
    if (up || down) return true;
  }
  return false;
}

/** Returns the first rule [password] breaks, or null when it is acceptable. */
export function validateNewPassword(password: string, username?: string): string | null {
  if (!password) return 'Password is required';
  if (password.length < 8 || password.length > 64) return 'Password must be between 8 and 64 characters';
  if (/\s/.test(password)) return 'Password must not contain spaces';
  if (!/[A-Z]/.test(password)) return 'Password must contain an uppercase letter';
  if (!/[a-z]/.test(password)) return 'Password must contain a lowercase letter';
  if (!/[0-9]/.test(password)) return 'Password must contain a number';
  if (!/[^A-Za-z0-9]/.test(password)) return 'Password must contain a special character';
  if (/(.)\1\1/.test(password)) return 'Password must not repeat a character 3 times in a row';
  if (hasSequence(password)) return 'Password must not contain a sequence such as 1234 or abcd';
  const u = (username ?? '').trim().toLowerCase();
  if (u.length >= 3 && password.toLowerCase().includes(u)) return 'Password must not contain your username';
  if (isCommon(password)) return 'This password is too common. Choose a stronger one';
  return null;
}
