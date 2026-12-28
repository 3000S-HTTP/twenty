// Both servers and the offline owner tool use the same printable format.
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function newRecoveryCode() {
  return hex(crypto.getRandomValues(new Uint8Array(10))).match(/.{4}/g).join('-');
}

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return hex(new Uint8Array(digest));
}

export async function recoveryHash(code) {
  const normalized = code.toLowerCase().replace(/[\s-]/g, '');
  if (!/^[a-f0-9]{20}$/.test(normalized)) return null;
  return sha256(normalized);
}

export const findRecoveryUser = `SELECT id FROM users
  WHERE (username = ? COLLATE NOCASE OR email = ? COLLATE NOCASE)
    AND recovery_hash = ? AND deleted_at IS NULL`;

export const replaceRecoveryCode = `UPDATE users SET recovery_hash = ?, reset_token = NULL, reset_expires = NULL
  WHERE id = ? AND password_hash = ? AND deleted_at IS NULL`;

// Check the old code again at write time. Only one concurrent request can use it.
export const resetWithCode = `UPDATE users SET password_hash = ?, password_salt = ?, recovery_hash = ?,
  reset_token = NULL, reset_expires = NULL WHERE id = ? AND recovery_hash = ? AND deleted_at IS NULL`;

export const changeWithPassword = `UPDATE users SET password_hash = ?, password_salt = ?
  WHERE id = ? AND password_hash = ? AND deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM sessions WHERE token = ? AND user_id = users.id AND expires_at > ?)`;

export function authCookie(name, value, lifetime, secure) {
  return `${name}=${value}; HttpOnly; Path=/; Max-Age=${lifetime / 1000}; SameSite=Lax${secure ? '; Secure' : ''}`;
}

// Run in the same transaction as the update. Match its freshly salted hash so a
// stale request which updated zero rows cannot revoke any newer sessions.
export const revokeOnPasswordUpdate = `DELETE FROM sessions WHERE user_id = ?
  AND EXISTS (SELECT 1 FROM users WHERE id = sessions.user_id AND password_hash = ?)`;

// Maximum requests and window length in minutes. Count even malformed requests.
export const authLimits = new Map([
  ['/api/auth/login', [20, 10]],
  ['/api/auth/signup', [15, 10]],
  ['/api/auth/reset', [15, 15]],
  ['/api/auth/recovery-code', [10, 15]],
]);

export async function authAttempt(pathname, address) {
  const [max, minutes] = authLimits.get(pathname);
  const ipHash = await sha256(address || 'unknown');
  const now = Date.now();
  return { now, params: [pathname, ipHash, now + minutes * 60000, max] };
}

export const expireAttempts = 'DELETE FROM auth_rate_limits WHERE expires_at <= ?';
// A full bucket changes zero rows. Never extend the window on retries.
export const recordAttempt = `INSERT INTO auth_rate_limits (action, ip_hash, attempts, expires_at)
  VALUES (?, ?, 1, ?) ON CONFLICT(action, ip_hash) DO UPDATE SET attempts = attempts + 1
  WHERE attempts < ?`;
