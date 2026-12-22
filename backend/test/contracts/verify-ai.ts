import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Verifier } from '@pact-foundation/pact';
import { HttpAiClient } from '../../src/analyses';

async function main() {
  const root = resolve(__dirname, '../../..');
  const localPython = resolve(root, 'ai-service/.venv/Scripts/python.exe');
  const python = process.env.PYTHON || (existsSync(localPython) ? localPython : process.platform === 'win32' ? 'python' : 'python3');
  const externalUrl = process.env.PACT_PROVIDER_URL;
  const child = externalUrl ? undefined : spawn(python, ['contract_provider.py'], {
    cwd: resolve(root, 'ai-service'), stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let errors = '';
  let startupError: Error | undefined;
  child?.stdout?.on('data', chunk => { output += String(chunk); });
  child?.stderr?.on('data', chunk => { errors += String(chunk); });
  child?.on('error', error => { startupError = error; });
  try {
    let url = externalUrl || '';
    for (let attempt = 0; !externalUrl && attempt < 300; attempt++) {
      if (startupError || child?.exitCode !== null) throw Error('Provider failed to start: ' + (startupError?.message || errors));
      const port = output.match(/CONTRACT_PORT=(\d+)/)?.[1];
      if (port) {
        url = 'http://127.0.0.1:' + port;
        try { if ((await fetch(url + '/openapi.json')).ok) break; } catch {}
        url = '';
      }
      await delay(500);
    }
    if (!url) throw Error('Provider startup timed out: ' + errors);
    const dir = resolve(root, 'backend/pacts');
    const pactUrls = readdirSync(dir).filter(name => name.endsWith('.json')).map(name => resolve(dir, name));
    if (!pactUrls.length) throw Error('Run npm run test:contract to generate the pact first');
    await new Verifier({ provider: 'Shopee AI service', providerBaseUrl: url, pactUrls }).verifyProvider();
    // The consumer also parses the complete real response, including optional fields.
    await new HttpAiClient(url + '/analyse', 'contract-fixture').analyse([
      { rating_id: '101', rating_star: 5, comment: 'Đóng gói rất tốt, giao nhanh.' },
    ]);
  } finally {
    child?.kill();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
