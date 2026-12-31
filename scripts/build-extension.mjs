/**
 * Builds ChekueIT Browser Guard.
 *   npm run build:extension           dist/      for chekueit.digital, plus the zip for the Chrome Web Store
 *   npm run build:extension -- --dev  dist-dev/  for a ChekueIT running on localhost:3000 (never publish this one)
 *   Add --firefox to a development build for Firefox's manifest.
 * The first one also writes the packages for Edge, Opera and Firefox. The code is the same in all of them.
 *
 * The address is fixed at build time. Both builds obey the same rule: the server
 * decides on every request whether the account's plan includes Browser Guard.
 */
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { zipSync } from 'fflate';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const dev = process.argv.includes('--dev');
/** Development only: another port on this computer. */
const port = Number(process.argv.find((a) => a.startsWith('--port='))?.slice(7) ?? 3000);
const server = dev ? `http://localhost:${port}` : 'https://chekueit.digital';
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = path.join(repo, 'extensions/browser-guard');
const dist = path.join(root, !dev ? 'dist' : port === 3000 ? 'dist-dev' : 'dist-test');

const shared = {
  root,
  configFile: false,
  envDir: false,
  base: './',
  publicDir: false,
  logLevel: 'warn',
  define: { __SERVER__: JSON.stringify(server) },
  resolve: {
    alias: {
      '@': repo,
      'node:url': path.join(root, 'src/shims/node-url.ts'),
      'node:crypto': path.join(root, 'src/shims/node-crypto.ts'),
    },
  },
};
/** The extension is in English for now, so the website's translation files stay out of it. */
const englishOnly = {
  name: 'english-only',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/src/i18n/index.ts')) return null;
    const out = code.replace(/import\.meta\.glob<[\s\S]*?>\('\.\/locales\/\*\.json'\)/, '{} as Record<string, () => Promise<{ default: Catalogue }>>');
    if (out === code) throw new Error('src/i18n/index.ts changed: the language files would end up in the extension.');
    return out;
  },
};

/** icons.tsx looks icons up by name, which would pack all of Solar. Import just the named ones. */
const usedIcons = {
  name: 'used-icons',
  enforce: 'pre',
  transform(code, id) {
    if (!id.replace(/\\/g, '/').endsWith('/src/components/ui/icons.tsx')) return null;
    const names = [...new Set([...code.matchAll(/= icon\('(\w+)'/g)].map((m) => m[1]))];
    const out = code
      .replace("import * as Bold from '@solar-icons/react/bold';", `import { ${names.map((n) => `${n} as B${n}`).join(', ')} } from '@solar-icons/react/bold';`)
      .replace("import * as Outline from '@solar-icons/react/outline';", `import { ${names.map((n) => `${n} as O${n}`).join(', ')} } from '@solar-icons/react/outline';`)
      .replace(/function icon\([^)]*\): IconComponent \{\s*const OutlineIcon = [^\n]+\n\s*const BoldIcon = [^\n]+\n/, 'function icon(OutlineIcon: SolarComponent, BoldIcon: SolarComponent, displayName: string): IconComponent {\n')
      .replace(/= icon\('(\w+)', ('\w+')\)/g, '= /*#__PURE__*/ icon(O$1 as unknown as SolarComponent, B$1 as unknown as SolarComponent, $2)');
    if (/\b(Bold|Outline)\[/.test(out) || out.includes('import * as Bold')) throw new Error('src/components/ui/icons.tsx changed: every Solar icon would end up in the extension.');
    return out;
  },
};

// The pages, then the service worker as one file.
await build({
  ...shared,
  plugins: [englishOnly, usedIcons, react({ jsxImportSource: '@/src/i18n' }), tailwindcss()],
  build: {
    outDir: dist, emptyOutDir: true, target: 'chrome116', modulePreload: { polyfill: false }, chunkSizeWarningLimit: 2000,
    rolldownOptions: { input: Object.fromEntries(['popup', 'panel', 'guard', 'check', 'download', 'dashboard'].map((n) => [n, path.join(root, `${n}.html`)])) },
  },
});
await build({
  ...shared,
  build: { outDir: dist, emptyOutDir: false, target: 'chrome116', lib: { entry: path.join(root, 'src/background.ts'), formats: ['es'], fileName: () => 'background.js' } },
});
// Runs inside pages, so it is one plain script.
await build({
  ...shared,
  build: { outDir: dist, emptyOutDir: false, target: 'chrome116', lib: { entry: path.join(root, 'src/hover.ts'), formats: ['iife'], name: 'chekueitHover', fileName: () => 'hover.js' } },
});

const manifest = JSON.parse(readFileSync(path.join(root, 'static/manifest.json'), 'utf8').replaceAll('__SERVER__', server));
if (dev) {
  // Tests only: nobody is there to answer Chrome's question.
  if (process.argv.includes('--allowed')) {
    manifest.host_permissions.push(...manifest.optional_host_permissions);
    manifest.permissions.push('downloads');
  }
  manifest.name += ' (development)';
  delete manifest.homepage_url;
}
/** Where browsers differ. Chrome, Edge and Brave take the manifest as it is. */
function manifestFor(browser) {
  const m = structuredClone(manifest);
  if (browser === 'chrome' || browser === 'edge') return m;
  const sidebar = { default_panel: 'panel.html', default_title: 'ChekueIT Browser Guard', default_icon: m.action.default_icon };
  delete m.side_panel;
  m.permissions = m.permissions.filter((p) => p !== 'sidePanel');
  if (browser === 'opera') return { ...m, sidebar_action: sidebar };
  delete m.minimum_chrome_version;
  return {
    ...m,
    background: { scripts: ['background.js'] },
    sidebar_action: { ...sidebar, open_at_install: false },
    browser_specific_settings: {
      gecko: {
        id: 'browser-guard@chekueit.digital',
        strict_min_version: '140.0',
        // Firefox shows these before installing. What each one covers is in docs/browser-guard-store.md.
        data_collection_permissions: { required: ['authenticationInfo', 'personallyIdentifyingInfo', 'browsingActivity', 'websiteContent'] },
      },
    },
  };
}
writeFileSync(path.join(dist, 'manifest.json'), JSON.stringify(dev && process.argv.includes('--firefox') ? manifestFor('firefox') : manifest, null, 2));
const icons = path.join(root, 'icons');
if (!existsSync(path.join(icons, 'icon-128.png'))) {
  const sharp = (await import('sharp')).default;
  mkdirSync(icons, { recursive: true });
  for (const size of [16, 32, 48, 128]) await sharp(path.join(root, 'icon.svg'), { density: 384 }).resize(size, size).png().toFile(path.join(icons, `icon-${size}.png`));
}
cpSync(icons, path.join(dist, 'icons'), { recursive: true });

const files = readdirSync(dist, { recursive: true }).map(String).filter((f) => statSync(path.join(dist, f)).isFile());
if (!dev) {
  // What is about to be uploaded must not know any other server.
  for (const f of files.filter((n) => /\.(js|html|json)$/.test(n))) {
    if (readFileSync(path.join(dist, f), 'utf8').includes('http://localhost:')) throw new Error(`${f} mentions a development server.`);
  }
  const content = Object.fromEntries(files.map((f) => [f.replace(/\\/g, '/'), new Uint8Array(readFileSync(path.join(dist, f)))]));
  for (const browser of ['chrome', 'edge', 'opera', 'firefox']) {
    const zip = path.join(root, `chekueit-browser-guard-${manifest.version}${browser === 'chrome' ? '' : `-${browser}`}.zip`);
    writeFileSync(zip, zipSync({ ...content, 'manifest.json': new TextEncoder().encode(JSON.stringify(manifestFor(browser), null, 2)) }, { level: 9 }));
    console.log(`For ${browser}: ${zip} (${Math.round(statSync(zip).size / 1024)} KB)`);
  }
}
console.log(`Built ${manifest.name} ${manifest.version} for ${server}: ${dist}`);
