import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';
import { AnalysesController } from '../src/analyses';
import type { AuthRequest } from '../src/auth';

const dependencies = vi.hoisted(() => ({ loadRows: vi.fn(), enforceRate: vi.fn() }));
vi.mock('../src/db', () => ({
  db: {
    select: (fields?: { chatAvailable?: unknown }) => ({
      from: () => ({
        where: async (...args: unknown[]) => {
          const rows = await dependencies.loadRows(...args);
          if (!fields?.chatAvailable) return rows;
          return rows.map(({ result, ...row }: { result?: Record<string, unknown> }) => {
            const { chat_corpus, product_info, ...summary } = result ?? {};
            return { ...row, result: result ? summary : null, chatAvailable: Boolean(chat_corpus) };
          });
        },
      }),
    }),
  },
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
    expect(detail).toEqual({ id, status: 'done', result: { counts }, chat_available: true, analysis: null });
    await expect(controller.chat(id, { question: 'Đóng gói?' }, request('other'), response()))
      .rejects.toMatchObject({ status: 403 });
    expect(fetchAI).not.toHaveBeenCalled();
  });

  it('returns the report using the analyzed sample for all its review counts', async () => {
    const completed = {
      total: 4, skipped: 2, sentiment: 'mixed', counts: { positive: 1, neutral: 0, negative: 2, insufficient: 1 },
      review_filter: { empty_count: 1 },
      review_warnings: {
        warning_count: 2, reason_counts: { duplicate_text: 2, rating_text_mismatch: 1, generic_text: 0 },
        groups: [{ id: '101', copies: 2, topScore: 0.9, summary: 'Hàng bị hỏng khi nhận' }],
      },
      review_risk: { review_count: 5, flagged_count: 3 },
      review_relevance: { review_count: 4, flagged_count: 1 },
      report_details: {
        productAspects: [{ label: 'Hương vị', total: 2, pos: 1, neu: 0, neg: 1 }],
        issues: [{ aspect: 'Chất lượng', text: 'Hàng bị hỏng khi nhận' }],
        samples: { positive: [], negative: [], neutral: [], insufficient: ['Chưa dùng, chưa biết sao'] },
      },
    };
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: completed }]);
    const detail = await controller.get(id, request('owner'), response());
    expect(detail?.analysis).toMatchObject({
      scope: { collected: 6, analyzed: 4, skippedEmpty: 1, excluded: 1 }, sentiment: completed.counts,
      aspects: ['Chất lượng', 'Giá', 'Giao hàng', 'Đóng gói', 'Shop']
        .map(label => ({ label, total: 0, pos: 0, neu: 0, neg: 0 })),
      integrity: { flagged: 2, flaggedBase: 4, groups: completed.review_warnings.groups },
      offTopic: 1, ...completed.report_details,
    });
    completed.review_relevance.review_count = 5;
    expect((await controller.get(id, request('owner'), response()))?.analysis?.offTopic).toBe(0);
  });

  it('sends only the saved review snapshot to the AI service', async () => {
    const star_counts = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 1 };
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: {
      sentiment: 'positive', total: 1, skipped: 0, counts, chat_corpus: corpus, star_counts,
    } }]);
    vi.stubEnv('AI_CHAT_URL', 'http://ai-service:9000/chat');
    vi.stubEnv('AI_SERVICE_TOKEN', 'unit-test-token');
    const expected = { answer: 'Đóng gói chắc chắn [review #101]', evidence: corpus.reviews,
      mode: 'extractive', retrieval: 'lexical' };
    const fetchAI = vi.fn(async (_url: string, options: RequestInit) => {
      const payload = JSON.parse(options.body as string);
      expect(payload).toMatchObject({ question: 'Đóng gói?', previous_question: 'Giao hàng?', corpus, counts });
      expect(payload.product_info).toBeUndefined();
      expect(payload.summary.star_counts).toEqual(star_counts);
      expect(payload.summary.review_digest).toMatchObject({
        scope: { collected: 1, analyzed: 1 },
        overall: { sentiment: 'positive', counts },
      });
      expect(Object.keys(payload).sort()).toEqual(['corpus', 'counts', 'previous_question', 'question', 'summary']);
      return new globalThis.Response(JSON.stringify(expected));
    });
    vi.stubGlobal('fetch', fetchAI);
    await expect(controller.chat(id, { question: '  Đóng gói?  ', previous_question: 'Giao hàng?' }, request('owner'), response()))
      .resolves.toEqual(expected);
    expect(fetchAI).toHaveBeenCalledTimes(1);
  });

  it('asks the owner to rerun an old analysis without a saved snapshot', async () => {
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: { counts } }]);
    await expect(controller.chat(id, { question: 'Đóng gói?' }, request('owner'), response()))
      .rejects.toMatchObject({ status: 409 });
  });

  it('uses the saved product listing for chat and keeps it out of polling responses', async () => {
    const product_info = { shop_id: '1', item_id: '2', description: 'Mỗi gói có 10 cây.' };
    dependencies.loadRows.mockResolvedValue([{ id, ownerId: 'owner', status: 'done', result: {
      counts, chat_corpus: corpus, product_info,
    } }]);
    vi.stubEnv('AI_CHAT_URL', 'http://ai-service:9000/chat');
    vi.stubEnv('AI_SERVICE_TOKEN', 'unit-test-token');
    const expected = {
      answer: 'Mỗi gói có 10 cây. [Shopee P1]', evidence: [],
      product_evidence: [{ id: 'P1', text: product_info.description }],
      mode: 'llm', retrieval: 'lexical',
    };
    const fetchAI = vi.fn(async (_url: string, options: RequestInit) => {
      expect(JSON.parse(options.body as string).product_info).toEqual(product_info);
      return new globalThis.Response(JSON.stringify(expected));
    });
    vi.stubGlobal('fetch', fetchAI);
    expect((await controller.get(id, request('owner'), response()))?.result).toEqual({ counts });
    await expect(controller.chat(id, { question: 'Mua được mấy cây?' }, request('owner'), response()))
      .resolves.toEqual(expected);
    expect(fetchAI).toHaveBeenCalledOnce();
  });
});
