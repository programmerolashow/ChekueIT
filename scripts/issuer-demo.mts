/**
 * Hackathon demo kit for the Issuer Verification Network.
 *
 * "Kobokash Demo Fintech" is FICTIONAL. Every receipt this script makes is
 * synthetic, labelled as a demonstration, and uses made-up names and numbers.
 * It is not modelled on any real company's documents.
 *
 *   npx tsx scripts/issuer-demo.mts keys       create the demo issuer's Ed25519 key pair
 *   npx tsx scripts/issuer-demo.mts receipts   write sample receipts to demo/issuer-network/
 *   npx tsx scripts/issuer-demo.mts seed --owner-email you@x --stage pending|submitted|live
 *        creates the fictional organisation in the DATABASE_URL database (use the
 *        hackathon Neon branch, never production). pending = org awaiting review;
 *        submitted = org verified, profile awaiting review; live = everything approved.
 *   npx tsx scripts/issuer-demo.mts unseed     removes it again
 *   npx tsx scripts/issuer-demo.mts check      verifies the receipts' signed codes against the database
 *
 * The private key stays in demo/issuer-network/private/ (gitignored): it plays
 * the issuer's own signing system. ChekueIT only ever receives the public key.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { CompactSign, exportJWK, generateKeyPair, importJWK } from 'jose';
import QRCode from 'qrcode';
import { jsPDF } from 'jspdf';

const OUT = join(process.cwd(), 'demo', 'issuer-network');
const PRIV = join(OUT, 'private');
const KEY_FILE = join(PRIV, 'kobokash-demo-signing-key.jwk.json');
const FORGER_FILE = join(PRIV, 'unregistered-forger-key.jwk.json');
const KID = 'kobokash-demo-1';

async function makeKey(file: string) {
  const { privateKey } = await generateKeyPair('EdDSA', { crv: 'Ed25519', extractable: true });
  const jwk = await exportJWK(privateKey);
  writeFileSync(file, JSON.stringify(jwk, null, 2));
  return jwk;
}

async function keys() {
  mkdirSync(PRIV, { recursive: true });
  writeFileSync(join(PRIV, '.gitignore'), '*\n');
  const jwk = existsSync(KEY_FILE) ? JSON.parse(readFileSync(KEY_FILE, 'utf8')) : await makeKey(KEY_FILE);
  if (!existsSync(FORGER_FILE)) await makeKey(FORGER_FILE);
  const pub = { kty: jwk.kty, crv: jwk.crv, x: jwk.x };
  writeFileSync(join(OUT, 'kobokash-demo-public-key.jwk.json'), JSON.stringify(pub, null, 2));
  console.log(`Key ID: ${KID}`);
  console.log('Public key to register in the organisation portal (Signing keys):');
  console.log(JSON.stringify(pub));
}

async function sign(claims: Record<string, string>, keyFile: string, kid: string) {
  const jwk = JSON.parse(readFileSync(keyFile, 'utf8'));
  const key = await importJWK(jwk, 'EdDSA');
  const jws = await new CompactSign(new TextEncoder().encode(JSON.stringify(claims)))
    .setProtectedHeader({ alg: 'EdDSA', kid })
    .sign(key);
  return `CHKV1:${jws}`;
}

interface Receipt {
  file: string;
  note: string;
  variant: 'KBK-R1' | 'KBK-R2';
  printed: { ref: string; amount: string; status: string; date: string; sender: string; beneficiary: string; bank: string; narration: string };
  qr: string | null;
}

async function pdf(r: Receipt) {
  const doc = new jsPDF({ unit: 'pt', format: [360, 600] });
  const v2 = r.variant === 'KBK-R2';
  doc.setFillColor(v2 ? 14 : 30, v2 ? 92 : 64, v2 ? 74 : 120);
  doc.rect(0, 0, 360, 74, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('Kobokash Demo Fintech', 24, 34);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('FICTIONAL COMPANY - DEMONSTRATION RECEIPT ONLY', 24, 54);
  doc.setTextColor(20, 24, 31);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('Transaction Receipt', 24, 104);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(110, 116, 128);
  doc.text(r.variant, 300, 104);

  const rows: Array<[string, string]> = [
    ['Transaction Reference', r.printed.ref],
    ['Amount', r.printed.amount],
    ['Status', r.printed.status],
    ['Date', r.printed.date],
    ['Sender', r.printed.sender],
    ['Beneficiary', r.printed.beneficiary],
    ['Beneficiary Bank', r.printed.bank],
    ['Narration', r.printed.narration],
  ];
  let y = 136;
  for (const [k, val] of rows) {
    doc.setFontSize(9);
    doc.setTextColor(110, 116, 128);
    doc.text(`${k}:`, 24, y);
    doc.setTextColor(20, 24, 31);
    doc.setFont('helvetica', k === 'Amount' ? 'bold' : 'normal');
    doc.setFontSize(k === 'Amount' ? 12 : 10);
    doc.text(val, 150, y);
    doc.setFont('helvetica', 'normal');
    y += 26;
  }
  if (r.qr) {
    const png = await QRCode.toDataURL(r.qr, { errorCorrectionLevel: 'M', margin: 1, width: 360 });
    doc.addImage(png, 'PNG', 105, y + 4, 150, 150);
    doc.setFontSize(8);
    doc.setTextColor(110, 116, 128);
    doc.text('Scan with ChekueIT to verify this receipt', 180, y + 168, { align: 'center' });
  }
  doc.setFontSize(7);
  doc.text('Kobokash Demo Fintech is not a real company. Synthetic data for the ChekueIT hackathon demo.', 180, 588, { align: 'center' });
  writeFileSync(join(OUT, r.file), Buffer.from(doc.output('arraybuffer')));
}

async function receipts() {
  if (!existsSync(KEY_FILE)) await keys();
  const base = {
    ref: 'KBK-2026-004812',
    amount: 'NGN 25,000.00',
    status: 'Successful',
    date: '18 Dec 2026, 14:32',
    sender: 'Adaeze Demo-Okafor',
    beneficiary: 'Tunde Example Stores',
    bank: 'Sample Microfinance Bank',
    narration: 'Payment for order #1042',
  };
  const claims = { ref: base.ref, amt: '25000.00', cur: 'NGN', typ: 'Transaction Receipt', ts: '2026-12-18T14:32:00+01:00' };
  const genuineQr = await sign(claims, KEY_FILE, KID);

  const v1 = { ...base, ref: 'KBK-2026-003377', amount: 'NGN 7,500.00', date: '02 Dec 2026, 09:10', narration: 'Airtime top-up' };
  const v1Qr = await sign({ ...claims, ref: v1.ref, amt: '7500.00', ts: '2026-12-02T09:10:00+01:00' }, KEY_FILE, KID);

  const list: Receipt[] = [
    { file: '1-genuine-receipt-v2.pdf', note: 'Genuine: signature valid and printed values match.', variant: 'KBK-R2', printed: base, qr: genuineQr },
    { file: '2-genuine-receipt-v1-layout.pdf', note: 'Genuine, older layout variant (KBK-R1).', variant: 'KBK-R1', printed: v1, qr: v1Qr },
    { file: '3-tampered-amount.pdf', note: 'Amount edited to NGN 250,000.00 after signing: tampering detected.', variant: 'KBK-R2', printed: { ...base, amount: 'NGN 250,000.00' }, qr: genuineQr },
    { file: '4-forged-unregistered-key.pdf', note: 'Signed with a key that is not registered to the issuer.', variant: 'KBK-R2', printed: base, qr: await sign(claims, FORGER_FILE, KID + '-x') },
    { file: '5-no-verification-code.pdf', note: 'No signed code: fails the issuer\'s signed-QR requirement.', variant: 'KBK-R2', printed: base, qr: null },
  ];
  for (const r of list) await pdf(r);
  writeFileSync(
    join(OUT, 'README.md'),
    `# Issuer Verification Network demo receipts\n\nKobokash Demo Fintech is fictional. All receipts are synthetic.\n\n${list.map((r) => `- **${r.file}**: ${r.note}`).join('\n')}\n`
  );
  console.log(`Wrote ${list.length} receipts to ${OUT}`);
}

export const DEMO_ORG_ID = 'org_kobokash_demo';
export const DEMO_PROFILE_ID = 'ipf_00000000000000000de0';

export const DEMO_DEFINITION = {
  aliases: ['Kobokash Demo Fintech', 'Kobokash'],
  domains: ['kobokash.example'],
  fields: [
    { key: 'reference', label: 'Transaction Reference', aliases: ['Reference', 'Ref'], required: true, signedClaim: 'ref' },
    { key: 'amount', label: 'Amount', aliases: [], required: true, signedClaim: 'amt' },
    { key: 'status', label: 'Status', aliases: ['Transaction Status'], required: true },
    { key: 'date', label: 'Date', aliases: ['Transaction Date'], required: false },
    { key: 'beneficiary', label: 'Beneficiary', aliases: ['Recipient'], required: false },
  ],
  variants: [
    { name: 'Receipt layout v1', marker: 'KBK-R1' },
    { name: 'Receipt layout v2', marker: 'KBK-R2' },
  ],
  rules: [
    { id: 'ref-format', kind: 'field_pattern', field: 'reference', pattern: 'KBK-[0-9]{4}-[0-9]{6}', severity: 'critical', description: 'Reference uses the KBK-YYYY-NNNNNN format' },
    { id: 'status-values', kind: 'value_in_list', field: 'status', values: ['Successful', 'Reversed', 'Failed'], severity: 'warning', description: 'Status is one Kobokash prints' },
    { id: 'brand-line', kind: 'text_present', text: 'Kobokash Demo Fintech', severity: 'warning', description: 'Issuer name printed on the receipt' },
    { id: 'signed', kind: 'signed_qr_required', severity: 'critical', description: 'Every receipt carries a signed verification code' },
  ],
};

async function sqlClient() {
  await import('dotenv/config');
  const { neon } = await import('@neondatabase/serverless');
  const url = process.env.DATABASE_URL ?? '';
  if (!url) throw new Error('DATABASE_URL is not set.');
  console.log(`Database host: ${new URL(url.replace(/^postgres(ql)?:/, 'http:')).hostname}`);
  return neon(url);
}

async function seed() {
  const arg = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
  const email = arg('--owner-email');
  const stage = arg('--stage') ?? 'live';
  if (!email || !['pending', 'submitted', 'live'].includes(stage)) {
    console.log('Usage: seed --owner-email <existing ChekueIT account email> --stage pending|submitted|live');
    return;
  }
  if (!existsSync(KEY_FILE)) await keys();
  const sql = await sqlClient();
  const [u] = await sql`SELECT id FROM app_users WHERE lower(email) = lower(${email})`;
  if (!u) throw new Error(`No ChekueIT account with email ${email}. Sign in once first.`);
  const orgStatus = stage === 'pending' ? 'pending' : 'verified';
  await sql`INSERT INTO organizations (id, name, display_name, official_domain, sector, owner_id, org_type, account_category,
              website, contact_email, country, verification_status)
            VALUES (${DEMO_ORG_ID}, 'Kobokash Demo Fintech', 'Kobokash Demo Fintech', 'kobokash.example', 'Fintech (fictional demo)',
              ${u.id}, 'financial_institution', 'business', 'kobokash.example', 'demo@kobokash.example', 'NG', ${orgStatus})
            ON CONFLICT (id) DO UPDATE SET verification_status = EXCLUDED.verification_status, owner_id = EXCLUDED.owner_id`;
  await sql`INSERT INTO organization_members (org_id, user_id, email, member_role) VALUES (${DEMO_ORG_ID}, ${u.id}, ${email}, 'owner')
            ON CONFLICT (org_id, user_id) DO NOTHING`;
  await sql`UPDATE app_users SET org_id = ${DEMO_ORG_ID}, role = CASE WHEN role = 'admin' THEN role ELSE 'business' END WHERE id = ${u.id}`;
  if (stage !== 'pending') {
    const def = JSON.stringify(DEMO_DEFINITION);
    const live = stage === 'live';
    await sql`INSERT INTO issuer_profiles (id, org_id, name, document_category, definition, status, approved_definition, approved_version, approved_at, submitted_at, created_by)
              VALUES (${DEMO_PROFILE_ID}, ${DEMO_ORG_ID}, 'Transaction receipt', 'Transaction Receipt', ${def}::jsonb,
                ${live ? 'approved' : 'submitted'}, ${live ? def : null}::jsonb, ${live ? 1 : 0}, ${live ? new Date().toISOString() : null}, now(), ${u.id})
              ON CONFLICT (id) DO UPDATE SET definition = EXCLUDED.definition, status = EXCLUDED.status,
                approved_definition = EXCLUDED.approved_definition, approved_version = EXCLUDED.approved_version, approved_at = EXCLUDED.approved_at`;
    const jwk = JSON.parse(readFileSync(KEY_FILE, 'utf8'));
    const pub = { crv: 'Ed25519', kty: 'OKP', x: jwk.x };
    const { createHash } = await import('node:crypto');
    const fp = createHash('sha256').update(JSON.stringify(pub)).digest('hex');
    await sql`INSERT INTO issuer_signing_keys (id, org_id, kid, alg, public_jwk, fingerprint, label, created_by)
              VALUES ('isk_00000000000000000de0', ${DEMO_ORG_ID}, ${KID}, 'EdDSA', ${JSON.stringify(pub)}::jsonb, ${fp}, 'Receipt signing key (demo)', ${u.id})
              ON CONFLICT (kid) DO NOTHING`;
  }
  console.log(`Seeded Kobokash Demo Fintech (${stage}) owned by ${email}.`);
}

async function unseed() {
  const sql = await sqlClient();
  await sql`UPDATE app_users SET org_id = NULL WHERE org_id = ${DEMO_ORG_ID}`;
  const r = await sql`DELETE FROM organizations WHERE id = ${DEMO_ORG_ID} RETURNING id`;
  console.log(r.length ? 'Removed the demo organisation.' : 'Nothing to remove.');
}

async function check() {
  await sqlClient();
  const { verifySignedToken } = await import('../src/server/issuer/engine.ts');
  const claims = { ref: 'KBK-2026-004812', amt: '25000.00', cur: 'NGN', typ: 'Transaction Receipt', ts: 'x' };
  const good = await verifySignedToken(await sign(claims, KEY_FILE, KID));
  const forged = await verifySignedToken(await sign(claims, FORGER_FILE, KID + '-x'));
  const swapped = await verifySignedToken(await sign(claims, FORGER_FILE, KID));
  console.log('genuine key   ->', good.status, good.organizationName ?? '');
  console.log('unregistered  ->', forged.status);
  console.log('forger w/ kid ->', swapped.status);
}

const cmd = process.argv[2];
if (cmd === 'keys') await keys();
else if (cmd === 'receipts') await receipts();
else if (cmd === 'seed') await seed();
else if (cmd === 'unseed') await unseed();
else if (cmd === 'check') await check();
else console.log('Usage: npx tsx scripts/issuer-demo.mts keys|receipts|seed|unseed|check');
