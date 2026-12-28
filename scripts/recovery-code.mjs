// Offline only: never connects to D1. Run privately after verifying ownership.
import { newRecoveryCode, recoveryHash } from '../functions/_lib/auth.js';
import { USERNAME_RE } from '../server/util.js';

const [username, ...extra] = process.argv.slice(2);
if (!username || extra.length || !USERNAME_RE.test(username)) {
  console.error('Usage: node scripts/recovery-code.mjs <username>');
  process.exitCode = 1;
} else {
  const code = newRecoveryCode();
  const hash = await recoveryHash(code);
  console.log(`Private recovery code for ${username} (shown once): ${code}`);
  console.log('Run only the SQL below in the correct D1 console. Verify exactly one row changed.');
  console.log(`UPDATE users SET recovery_hash = '${hash}', reset_token = NULL, reset_expires = NULL WHERE username = '${username}' COLLATE NOCASE AND deleted_at IS NULL;`);
}
