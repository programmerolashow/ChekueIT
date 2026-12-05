/**
 * Provisions a SUPER_ADMIN, bound to the immutable Neon Auth user id. This is
 * the ONLY way to create a SUPER_ADMIN: the dashboard API refuses to grant it.
 *
 *   npm run admin:bootstrap -- <user-id> "<reason>"
 *
 * The user must have signed in once (so an app_users row exists). Reads
 * DATABASE_URL from .env. The grant is written to admin_audit_logs with
 * actor "bootstrap-script".
 */
import 'dotenv/config';
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

const [userId, reason] = process.argv.slice(2);
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (.env).');
  process.exit(1);
}
if (!userId || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) || !reason || reason.trim().length < 5) {
  console.error('Usage: npm run admin:bootstrap -- <user-id> "<reason, at least 5 characters>"');
  process.exit(1);
}

const sql = neon(url);
const [user] = await sql`SELECT id, email, status FROM app_users WHERE id = ${userId}`;
if (!user) {
  console.error(`No app_users row for ${userId}. The person must sign in to ChekueIT once first.`);
  process.exit(1);
}
if (user.status === 'suspended') {
  console.error('This account is suspended. Reactivate it before granting SUPER_ADMIN.');
  process.exit(1);
}
const [before] = await sql`SELECT role FROM admin_roles WHERE user_id = ${userId}`;
await sql`
  INSERT INTO admin_roles (user_id, role, granted_by, granted_at) VALUES (${userId}, 'SUPER_ADMIN', NULL, now())
  ON CONFLICT (user_id) DO UPDATE SET role = 'SUPER_ADMIN', granted_by = NULL, granted_at = now()`;
await sql`
  INSERT INTO admin_audit_logs (id, actor_id, actor_email, actor_role, action, target_type, target_id, reason, metadata, result)
  VALUES (${`aal_${crypto.randomBytes(8).toString('hex')}`}, 'bootstrap-script', 'bootstrap@script.local', 'SYSTEM',
          'ADMIN_ROLE_SET', 'user', ${userId}, ${reason.trim().slice(0, 1000)},
          ${JSON.stringify({ email: user.email, from: before?.role ?? null, to: 'SUPER_ADMIN', via: 'bootstrap-super-admin.ts' })}::jsonb, 'success')`;
console.log(`${user.email} is now SUPER_ADMIN.`);
