import { build, loadEnv } from 'vite';
import { mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
await mkdir('dist', { recursive: true });
for (const name of ['page', 'content', 'background', 'popup']) {
  await build({ configFile: false, build: { emptyOutDir: false, outDir: 'dist', lib: { entry: resolve('src', `${name}.ts`), name: name.toUpperCase(), formats: ['iife'], fileName: () => `${name}.js` }, minify: false } });
}
await copyFile('manifest.json', 'dist/manifest.json');
await copyFile('popup.html', 'dist/popup.html');
const env = loadEnv('production', process.cwd(), 'VITE_');
const origin = new URL(env.VITE_API_BASE_URL || 'http://localhost:8000').origin;
const manifest = JSON.parse(await readFile('dist/manifest.json', 'utf8'));
manifest.host_permissions = ['https://shopee.vn/*', `${origin}/*`];
if (env.VITE_GOOGLE_CLIENT_ID && !env.VITE_GOOGLE_CLIENT_ID.startsWith('your-')) {
  manifest.oauth2 = { client_id: env.VITE_GOOGLE_CLIENT_ID, scopes: ['openid', 'email'] };
}
await writeFile('dist/manifest.json', JSON.stringify(manifest, null, 2));
