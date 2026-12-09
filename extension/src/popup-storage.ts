import type { ChatAnswer } from './messages';

export type ChatTurn = {
  analysisId: string;
  question: string;
  response: Omit<ChatAnswer, 'evidence'> & { evidence: Pick<ChatAnswer['evidence'][number], 'rating_id' | 'rating_star'>[] };
};

export const CHAT_HISTORY_LIMIT = 20;
export const chatHistoryKey = (email: string, itemId: string) => `chatHistory:${JSON.stringify([email, itemId])}`;
export const FOLLOW_UP = /^(?:còn )?(?:(?:có )?bao nhiêu(?: (?:người|review|đánh giá)(?: (?:nói|thấy|nhắc đến) (?:vậy|thế))?)?|(?:chiếm )?bao nhiêu phần trăm|có nhiều không|vì sao|tại sao|cụ thể(?: là gì)?|(?:review|đánh giá|cái) nào)[?.!]*$/i;

export function tokenValid(token: string) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='))).exp;
    return typeof exp === 'number' && exp > Date.now() / 1000 + 30;
  } catch { return false; }
}
