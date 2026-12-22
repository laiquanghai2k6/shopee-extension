import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';

const spec = parse(readFileSync(resolve(__dirname, '../../../docs/openapi.yaml'), 'utf8'));
const base = 'urn:shopee:openapi';
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, base);
const escapePointer = (value: string) => value.replace(/~/g, '~0').replace(/\//g, '~1');

export function responseValidator(path: string, method: string, status: number, mediaType: string) {
  let pointer = '/paths/' + escapePointer(path) + '/' + method.toLowerCase() + '/responses/' + status;
  let response = spec.paths[path]?.[method.toLowerCase()]?.responses?.[String(status)];
  const seen = new Set<string>();
  while (response?.$ref) {
    const ref: string = response.$ref;
    if (!ref.startsWith('#/') || seen.has(ref)) throw Error('Unsupported response reference: ' + ref);
    seen.add(ref);
    pointer = ref.slice(1);
    response = pointer.slice(1).split('/').reduce((value: any, key: string) =>
      value?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
  }
  if (!response?.content?.[mediaType]?.schema) throw Error('No response schema for ' + pointer + ' ' + mediaType);
  return ajv.compile({ $ref: base + '#' + pointer + '/content/' + escapePointer(mediaType) + '/schema' });
}
