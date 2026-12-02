export type Rating = Record<string, unknown>;
export type Review = { shop_id: string; item_id: string; rating_id: string; rating_star: number; comment: string; author_username: string; ctime: number; has_media: boolean; like_count: number; variation: string | null };
export type StarFilter = 0 | 1 | 2 | 3 | 4 | 5;
export type PageRequest = { type: 'SRA_FETCH'; channel: 'analyser' | 'collector'; shopid: string; itemid: string; max: number; star: StarFilter };
export type PageResult = { type: 'SRA_RESULT'; channel: 'analyser' | 'collector'; shopid: string; itemid: string; star: StarFilter; ok: true; ratings: Rating[] } | { type: 'SRA_RESULT'; channel: 'analyser' | 'collector'; shopid: string; itemid: string; star: StarFilter; ok: false; error: string };
export type ExtensionMessage = { type: 'SEND_REVIEWS'; shopid: string; itemid: string; star: StarFilter; ratings: Rating[] } | { type: 'LOGIN' | 'REGISTER'; email: string; password: string } | { type: 'GOOGLE_LOGIN' } | { type: 'ENSURE_SESSION' } | { type: 'ANALYSE'; itemid: string } | { type: 'GET_ANALYSIS'; id: string };
