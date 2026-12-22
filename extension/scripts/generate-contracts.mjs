import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { createRequire } from 'node:module';
import Ajv from 'ajv';
import standaloneCode from 'ajv/dist/standalone/index.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { build } from 'esbuild';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const spec = parse(await readFile(resolve(root, '../docs/openapi.yaml'), 'utf8'));
// OpenAPI 3.0 nullable is represented as a JSON Schema union for AJV.
function normalize(value) {
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== 'object') return value;
  const { nullable, ...rest } = value;
  const result = Object.fromEntries(Object.entries(rest).map(([key, entry]) => [key, normalize(entry)]));
  return nullable ? { anyOf: [result, { type: 'null' }] } : result;
}
const ajv = new Ajv({ strict: false, code: { source: true } });
addFormats(ajv);
const base = 'urn:shopee:extension-openapi';
ajv.addSchema(normalize(spec), base);
const routes = {
  ingest: ['/api/v1/reviews/ingest', 'post', '200'],
  createAnalysis: ['/api/v1/products/{itemId}/analyses', 'post', '202'],
  analysis: ['/api/v1/analyses/{id}', 'get', '200'],
  chat: ['/api/v1/analyses/{id}/chat', 'post', '200'],
  recommendation: ['/api/v1/products/{itemId}/recommendation-profile', 'get', '200'],
};
const escape = value => value.replace(/~/g, '~0').replace(/\//g, '~1');
const exports = {};
for (const [name, [path, method, status]] of Object.entries(routes)) {
  const ref = base + '#/paths/' + escape(path) + '/' + method + '/responses/' + status + '/content/application~1json/schema';
  if (!ajv.getSchema(ref)) throw Error('Missing response schema for ' + name);
  exports[name] = ref;
}
const source = standaloneCode(ajv, exports);
const require = createRequire(import.meta.url);
const output = await build({
  absWorkingDir: root,
  stdin: { contents: source, resolveDir: root, sourcefile: 'validators.cjs' },
  bundle: true, platform: 'browser', format: 'cjs', minify: true, write: false,
  plugins: [{
    name: 'resolve-validator-runtime',
    setup(build) {
      build.onResolve({ filter: /^(ajv|ajv-formats)\// }, args => ({ path: require.resolve(args.path) }));
    },
  }],
});
const dir = resolve(root, 'src/generated');
await mkdir(dir, { recursive: true });
const bundle = 'const generated = (() => { const module = { exports: {} }; const exports = module.exports;\n' +
  output.outputFiles[0].text + '\nreturn module.exports; })();\n' +
  Object.keys(routes).map(name => 'export const ' + name + ' = generated.' + name + ';').join('\n');
await writeFile(resolve(dir, 'validators.js'), '// Generated from docs/openapi.yaml. Do not edit.\n' + bundle + '\n');
await writeFile(resolve(dir, 'validators.d.ts'), Object.keys(routes).map(name =>
  'export const ' + name + ': (value: unknown) => boolean;').join('\n') + '\n');
