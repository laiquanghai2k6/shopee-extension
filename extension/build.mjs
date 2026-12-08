import { build, loadEnv } from 'vite';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const env = loadEnv('production', process.cwd(), 'VITE_');
const origin = new URL(env.VITE_API_BASE_URL || 'http://localhost:8000').origin;
for (const variant of [
  { root: '.', out: 'dist', channel: 'analyser', entries: ['page', 'content', 'background', 'popup'] },
  { root: '../collector', out: '../collector/dist', channel: 'collector', entries: ['page', 'content', 'background'] },
]) {
  await mkdir(variant.out, { recursive: true });
  for (const name of variant.entries) {
    const entry = name === 'page' ? resolve('src/page.ts') : resolve(variant.root, 'src', `${name}.ts`);
    await build({ configFile: false, define: { __SRA_CHANNEL__: JSON.stringify(variant.channel) },
      build: { emptyOutDir: false, outDir: variant.out, lib: { entry, name: name.toUpperCase(), formats: ['iife'], fileName: () => `${name}.js` }, minify: false } });
  }
  await copyFile(resolve(variant.root, 'manifest.json'), resolve(variant.out, 'manifest.json'));
  const manifest = JSON.parse(await readFile(resolve(variant.out, 'manifest.json'), 'utf8'));
  manifest.host_permissions = ['https://shopee.vn/*', `${origin}/*`];
  if (variant.channel === 'analyser') {
    await copyFile('popup.html', resolve(variant.out, 'popup.html'));
    await copyFile('report.js', resolve(variant.out, 'report.js'));
    if (env.VITE_GOOGLE_CLIENT_ID && !env.VITE_GOOGLE_CLIENT_ID.startsWith('your-')) {
      manifest.oauth2 = { client_id: env.VITE_GOOGLE_CLIENT_ID, scopes: ['openid', 'email'] };
    }
  }
  await writeFile(resolve(variant.out, 'manifest.json'), JSON.stringify(manifest, null, 2));
}
