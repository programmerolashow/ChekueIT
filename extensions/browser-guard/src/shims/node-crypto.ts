/** Browser stand-in for node:crypto: only createHash('sha256').update(s).digest('hex'). */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

function createHash(alg: string) {
  if (alg !== 'sha256') throw new Error(`Unsupported hash ${alg}`);
  const parts: Uint8Array[] = [];
  const api = {
    update(s: string) {
      parts.push(utf8ToBytes(s));
      return api;
    },
    digest(_enc: 'hex') {
      const len = parts.reduce((n, p) => n + p.length, 0);
      const all = new Uint8Array(len);
      let o = 0;
      for (const p of parts) {
        all.set(p, o);
        o += p.length;
      }
      return bytesToHex(sha256(all));
    },
  };
  return api;
}
export default { createHash };
export { createHash };
