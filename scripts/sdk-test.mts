/**
 * Both SDKs against a small local server: what they send, and what they do
 * with every kind of refusal. No ChekueIT server, keys or internet needed.
 *   npm run test:sdk
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import crypto from 'node:crypto';
import { ChekueIT, ChekueITError, verifyWebhookSignature } from '../sdks/js/src/index.ts';

const KEY = `chk_test_${'a'.repeat(48)}`;
const seen: string[] = [];
const server = createServer(async (q, s) => {
  let body = '';
  for await (const x of q) body += x;
  seen.push(body);
  const reply = (code: number, text: string) => void s.writeHead(code, { 'content-type': 'application/json', 'x-request-id': 'req_1' }).end(text);
  if (q.url === '/plain/account') return reply(429, '{"error":"Too many requests."}');
  if (q.url === '/shape/account') return reply(413, '{"success":false,"error":{"code":"FILE_TOO_LARGE","message":"Too big."},"meta":{"request_id":"req_2"}}');
  if (q.url === '/html/account') return reply(502, '<h1>Bad gateway</h1>');
  if (q.url === '/list/account') return reply(200, '[]');
  reply(200, '{"success":true,"data":{"id":"ver_1"},"meta":{}}');
}).listen(0, '127.0.0.1');
await new Promise((r) => server.once('listening', r));
const at = (p: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}/${p}`;
const EXPECT = { plain: 'RATE_LIMIT_EXCEEDED', shape: 'FILE_TOO_LARGE', html: 'INVALID_RESPONSE', list: 'INVALID_RESPONSE' };
const sentWell = (name: string) => {
  assert.equal(seen.length, 3, name);
  for (const b of seen) assert.match(b, /name="metadata"\r\n\r\n\{"order": ?"42"\}/, name);
  assert.match(seen[2], /name="async"\r\n\r\ntrue/, name);
  seen.length = 0;
};

for (const [p, code] of Object.entries(EXPECT)) {
  await assert.rejects(new ChekueIT({ apiKey: KEY, baseUrl: at(p) }).account(), (e: unknown) => e instanceof ChekueITError && e.code === code && !!e.message, `JavaScript: ${p}`);
}
seen.length = 0;
const js = new ChekueIT({ apiKey: KEY, baseUrl: at('ok') });
const metadata = { order: '42' };
await js.verifyDocument(new Uint8Array([1]), { metadata });
await js.verifyQr({ image: new Uint8Array([1]) }, { metadata });
await js.verifyIssuerDocument({ file: new Uint8Array([1]) }, { metadata, async: true });
sentWell('JavaScript');
// A webhook signed with the new secret, then the old one: both must pass, nothing else.
const now = Math.floor(Date.now() / 1000);
const sign = (secret: string, time = now) => crypto.createHmac('sha256', secret).update(`${time}.{}`).digest('hex');
const HEADERS: Array<[string, boolean]> = [
  [`t=${now},v1=${sign('mine')}`, true],
  [`t=${now},v1=${sign('mine')},v1=${sign('old')}`, true],
  [`t=${now},v1=${sign('new')},v1=${sign('mine')}`, true],
  [`t=${now},v1=${sign('new')},v1=${sign('old')}`, false],
  [`t=${now - 3600},v1=${sign('mine', now - 3600)}`, false],
  [`t=${now},v1=é`, false],
  [`t=${now}`, false],
  ['', false],
];
for (const [header, good] of HEADERS) assert.equal(await verifyWebhookSignature('{}', header, 'mine'), good, `JavaScript signature: ${header}`);
console.log('ok   JavaScript SDK');

const py = `
import sys, json
sys.dont_write_bytecode = True
sys.path.insert(0, 'sdks/python')
from chekueit import ChekueIT, ChekueITError, verify_webhook_signature
key, root, expect = sys.argv[1], sys.argv[2], json.loads(sys.argv[3])
for header, good in json.loads(sys.argv[4]):
    assert verify_webhook_signature(b'{}', header, 'mine') is good, header
for path, code in expect.items():
    try:
        ChekueIT(key, base_url=root + path).account()
        raise SystemExit('no error for ' + path)
    except ChekueITError as e:
        assert e.code == code, (path, e.code)
c = ChekueIT(key, base_url=root + 'ok')
m = {'order': '42'}
c.verify_document(b'x', metadata=m)
c.verify_qr(image=b'x', metadata=m)
c.verify_issuer_document(file=b'x', metadata=m, async_=True)
`;
const p = spawn(process.platform === 'win32' ? 'python' : 'python3', ['-c', py, KEY, at(''), JSON.stringify(EXPECT), JSON.stringify(HEADERS)], { stdio: ['ignore', 'inherit', 'inherit'] });
seen.length = 0;
const code = await new Promise((r) => p.once('close', r));
assert.equal(code, 0, 'the Python part failed');
seen.splice(0, seen.length - 3);
sentWell('Python');
console.log('ok   Python SDK\nAll passed');
server.close();
