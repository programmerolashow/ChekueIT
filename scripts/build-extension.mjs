/**
 * Builds ChekueIT Browser Guard into extensions/browser-guard/dist (load it
 * unpacked from chrome://extensions). Bundles the extension with ChekueIT's own
 * normalisation and look-alike modules; node:url / node:crypto are shimmed.
 *
 *   npm run build:extension
 */
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../extensions/browser-guard');
const dist = path.join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(path.join(dist, 'icons'), { recursive: true });

await build({
  entryPoints: ['background', 'popup', 'guard'].map((n) => path.join(root, 'src', `${n}.ts`)),
  outdir: dist,
  bundle: true,
  format: 'esm',
  target: 'chrome116',
  minify: false,
  sourcemap: false,
  legalComments: 'none',
  alias: {
    'node:url': path.join(root, 'src/shims/node-url.ts'),
    'node:crypto': path.join(root, 'src/shims/node-crypto.ts'),
  },
  logLevel: 'warning',
});

cpSync(path.join(root, 'static'), dist, { recursive: true });
const icons = path.join(root, 'icons');
if (!existsSync(path.join(icons, 'icon-128.png'))) {
  // Render the Sentry shield to PNG once (committed afterwards).
  const sharp = (await import('sharp')).default;
  mkdirSync(icons, { recursive: true });
  for (const size of [16, 32, 48, 128]) {
    await sharp(path.join(root, 'icon.svg'), { density: 384 }).resize(size, size).png().toFile(path.join(icons, `icon-${size}.png`));
  }
}
cpSync(icons, path.join(dist, 'icons'), { recursive: true });
console.log(`Built ChekueIT Browser Guard → ${dist}`);
