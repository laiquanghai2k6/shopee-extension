const { spawnSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const { resolve } = require('node:path');
const root = resolve(__dirname, '..');
if (!process.env.TEST_DATABASE_URL) {
  console.error('Set TEST_DATABASE_URL to a disposable PostgreSQL database and configure Redis.');
  process.exit(1);
}
if (!existsSync(resolve(root, 'pacts/Shopee extension-Shopee backend.json'))) {
  console.error('Run the extension consumer pact test first.');
  process.exit(1);
}
const result = spawnSync(process.execPath, [
  resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', 'test/extension.provider.test.ts',
], { cwd: root, stdio: 'inherit', env: { ...process.env, VERIFY_EXTENSION_PACT: '1' } });
process.exit(result.status ?? 1);
