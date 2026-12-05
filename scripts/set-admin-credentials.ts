/**
 * Sets (or resets) an administrator's admin-panel sign-in: login email and
 * password. Only the PBKDF2 hash is stored; the password is never written to
 * disk or logs. Normally changed from the dashboard (Security tab); this
 * script is for first setup and recovery.
 *
 *   npm run admin:credentials -- <user-id> <login-email>
 *     Password: read from the ADMIN_PASSWORD environment variable, or asked
 *     for on the terminal with input hidden.
 *
 *   npm run admin:credentials -- --clear-ip-allowlist
 *     Recovery after an IP change locked you out: empties the allowlist.
 *
 * Reads DATABASE_URL from .env. Every change is written to admin_audit_logs.
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { hashPassword, passwordProblem } from '../src/server/adminAuth.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (.env).');
  process.exit(1);
}
const sql = neon(url);

async function audit(action: string, targetType: string, targetId: string, metadata: Record<string, unknown>) {
  await sql`
    INSERT INTO admin_audit_logs (id, actor_id, actor_email, actor_role, action, target_type, target_id, reason, metadata, result)
    VALUES (${`aal_${crypto.randomBytes(8).toString('hex')}`}, 'credentials-script', 'credentials@script.local', 'SYSTEM',
            ${action}, ${targetType}, ${targetId}, 'Set from scripts/set-admin-credentials.ts', ${JSON.stringify(metadata)}::jsonb, 'success')`;
}

function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    let value = '';
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (ch: string) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode?.(false);
        stdin.pause();
        stdin.off('data', onData);
        process.stdout.write('\n');
        resolve(value);
      } else if (ch === '\u0003') {
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        value = value.slice(0, -1);
      } else {
        value += ch;
      }
    };
    stdin.on('data', onData);
  });
}

const args = process.argv.slice(2);
if (args[0] === '--clear-ip-allowlist') {
  const rows = await sql`DELETE FROM admin_ip_allowlist RETURNING entry`;
  await audit('ADMIN_IP_ALLOWLIST_CLEARED', 'ip_allowlist', 'all', { removed: rows.length });
  console.log(`IP allowlist cleared (${rows.length} entr${rows.length === 1 ? 'y' : 'ies'} removed).`);
  process.exit(0);
}

const [userId, loginEmailRaw] = args;
const loginEmail = (loginEmailRaw ?? '').trim().toLowerCase();
if (!userId || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail)) {
  console.error('Usage: npm run admin:credentials -- <user-id> <login-email>');
  process.exit(1);
}
const [role] = await sql`SELECT role FROM admin_roles WHERE user_id = ${userId}`;
if (!role) {
  console.error('This user has no admin role. Grant one first (npm run admin:bootstrap).');
  process.exit(1);
}
const password = process.env.ADMIN_PASSWORD ?? (await askHidden('Admin password: '));
const problem = passwordProblem(password);
if (problem) {
  console.error(problem);
  process.exit(1);
}
const hash = await hashPassword(password);
await sql`
  INSERT INTO admin_credentials (user_id, login_email, password_hash, updated_at, updated_by)
  VALUES (${userId}, ${loginEmail}, ${hash}, now(), 'credentials-script')
  ON CONFLICT (user_id) DO UPDATE SET login_email = EXCLUDED.login_email, password_hash = EXCLUDED.password_hash,
    failed_attempts = 0, locked_until = NULL, updated_at = now(), updated_by = 'credentials-script'`;
await sql`UPDATE admin_sessions SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL`;
await audit('ADMIN_CREDENTIALS_SET', 'admin_credentials', userId, { loginEmail, role: role.role });
console.log(`Admin sign-in set for ${loginEmail} (${role.role}). Existing admin sessions were ended.`);
