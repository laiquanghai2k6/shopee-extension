import type { paths } from './generated/openapi';
import * as validators from './generated/validators.js';

export type ApiResponses = {
  ingest: paths['/api/v1/reviews/ingest']['post']['responses'][200]['content']['application/json'];
  createAnalysis: paths['/api/v1/products/{itemId}/analyses']['post']['responses'][202]['content']['application/json'];
  analysis: paths['/api/v1/analyses/{id}']['get']['responses'][200]['content']['application/json'];
  chat: paths['/api/v1/analyses/{id}/chat']['post']['responses'][200]['content']['application/json'];
  recommendation: paths['/api/v1/products/{itemId}/recommendation-profile']['get']['responses'][200]['content']['application/json'];
};

type Contract = keyof ApiResponses;
const routes: [string, RegExp, Contract][] = [
  ['POST', /^\/reviews\/ingest$/, 'ingest'],
  ['POST', /^\/products\/[^/]+\/analyses$/, 'createAnalysis'],
  ['GET', /^\/analyses\/[^/]+$/, 'analysis'],
  ['POST', /^\/analyses\/[^/]+\/chat$/, 'chat'],
  ['GET', /^\/products\/[^/]+\/recommendation-profile$/, 'recommendation'],
];

export function validateApiResponse(path: string, method: string, data: unknown) {
  const pathname = path.split('?')[0];
  const route = routes.find(([verb, pattern]) => verb === method.toUpperCase() && pattern.test(pathname));
  // Other endpoints retain their existing response handling.
  if (route && !validators[route[2]](data)) {
    throw Error('Phản hồi máy chủ không đúng định dạng cho ' + route[2] + '.');
  }
  return data;
}

export async function contractFetch(url: string, path: string, init: RequestInit) {
  const response = await fetch(url, init);
  const data = await response.json();
  if (response.ok) validateApiResponse(path, init.method ?? 'GET', data);
  return { response, data };
}
