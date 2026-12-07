import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { AnalysesController } from '../src/analyses';
import type { AuthRequest } from '../src/auth';

const dependencies = vi.hoisted(() => ({ loadRows: vi.fn(), enforceRate: vi.fn() }));
vi.mock('../src/db', () => ({
  db: { select: () => ({ from: () => ({ where: dependencies.loadRows }) }) },
}));
vi.mock('../src/platform', () => ({ enforceRate: dependencies.enforceRate }));

const id = '1efd7fff-9e7e-43ee-9352-d4c21a05b076';
const corpus = {
  product_title: 'Hộp thủy tinh',
  reviews: [{ rating_id: '101', rating_star: 5, comment: 'Đóng gói chắc chắn' }],
};
const counts = { positive: 1, negative: 0, neutral: 0 };
const request = (userId: string) => ({ userId, headers: {} }) as AuthRequest;
const response = () => ({ setHeader: vi.fn() }) as unknown as Response;
const controller = new AnalysesController();

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

describe('analysis review chat', () => {
  it('hides the corpus from analysis polling and blocks other owners', async () => {
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: {
      counts, chat_corpus: corpus,
    } }]);
    const fetchAI = vi.fn();
    vi.stubGlobal('fetch', fetchAI);
    const detail = await controller.get(id, request('owner'), response());
    expect(detail).toEqual({ id, status: 'done', result: { counts }, chat_available: true });
    await expect(controller.chat(id, { question: 'Đóng gói?' }, request('other'), response()))
      .rejects.toMatchObject({ status: 403 });
    expect(fetchAI).not.toHaveBeenCalled();
  });

  it('sends only the saved review snapshot to the AI service', async () => {
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: {
      counts, chat_corpus: corpus,
    } }]);
    vi.stubEnv('AI_CHAT_URL', 'http://ai-service:9000/chat');
    vi.stubEnv('AI_SERVICE_TOKEN', 'unit-test-token');
    const expected = { answer: 'Đóng gói chắc chắn [review #101]', evidence: corpus.reviews,
      mode: 'extractive', retrieval: 'lexical' };
    const fetchAI = vi.fn(async (_url: string, options: RequestInit) => {
      expect(JSON.parse(options.body as string)).toEqual({ question: 'Đóng gói?', corpus, counts });
      return new globalThis.Response(JSON.stringify(expected));
    });
    vi.stubGlobal('fetch', fetchAI);
    await expect(controller.chat(id, { question: '  Đóng gói?  ' }, request('owner'), response()))
      .resolves.toEqual(expected);
    expect(fetchAI).toHaveBeenCalledTimes(1);
  });

  it('asks the owner to rerun an old analysis without a saved snapshot', async () => {
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: { counts } }]);
    await expect(controller.chat(id, { question: 'Đóng gói?' }, request('owner'), response()))
      .rejects.toMatchObject({ status: 409 });
  });
});
