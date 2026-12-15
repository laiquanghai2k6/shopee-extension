import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const errorRate = new Rate('errors');
const BASE_URL = 'http://localhost:8000/api/v1';

// Real tokens created by create-tokens.sh
const TOKENS = [
  { "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJraW5kIjoiYWNjb3VudCIsImlhdCI6MTc5NzA3NTk1MCwiZXhwIjoxNzk3MDc5NTUwLCJpc3MiOiJzaG9wZWUtcmV2aWV3cy1hcGkiLCJzdWIiOiI4MWJjOTk3Zi04ZGY0LTQ1MTItODg2ZS00YzQ5ZTlkYmE3MmIifQ.M5mI2y2bCb2xIUhCxiLCXg4m92eQnkNs0wWr8AyOkQA", "shopId": "10001", "itemId": "20001" },
  { "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJraW5kIjoiYWNjb3VudCIsImlhdCI6MTc5NzA3NTk2NCwiZXhwIjoxNzk3MDc5NTY0LCJpc3MiOiJzaG9wZWUtcmV2aWV3cy1hcGkiLCJzdWIiOiJmNjljYWYzNy1jMjI4LTRmNzItOTViNi1hZTFlOTg0NzRiMjAifQ.jsDt9yGG-FKFFGbZMX_Xd_PTqPW9O5EEgpCe7QkMk7A", "shopId": "10002", "itemId": "20002" },
  { "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJraW5kIjoiYWNjb3VudCIsImlhdCI6MTc5NzA3NTk3OCwiZXhwIjoxNzk3MDc5NTc4LCJpc3MiOiJzaG9wZWUtcmV2aWV3cy1hcGkiLCJzdWIiOiI0YTY4MzAyZi03ZjgzLTRmM2EtOTc5NS1iZDdjNDAzOTY2NGYifQ.2qo91fjd1ccdOIGaTFJFBSb3T58GVfwOI9ilPzwfr10", "shopId": "10003", "itemId": "20003" },
  { "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJraW5kIjoiYWNjb3VudCIsImlhdCI6MTc5NzA3NTk5MiwiZXhwIjoxNzk3MDc5NTkyLCJpc3MiOiJzaG9wZWUtcmV2aWV3cy1hcGkiLCJzdWIiOiJiOGY1ZDQ4MC0wODhmLTRlMDAtOWU0NS1hZjg1NTQ0NDI0NzgifQ.9rVUctCCeY9R2XI5sMnKkHmAFlxAxOT8d2UonF8E2Bw", "shopId": "10004", "itemId": "20004" },
  { "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJraW5kIjoiYWNjb3VudCIsImlhdCI6MTc5NzA3NjAwNiwiZXhwIjoxNzk3MDc5NjA2LCJpc3MiOiJzaG9wZWUtcmV2aWV3cy1hcGkiLCJzdWIiOiJhNGQ0NjE2NC1iNTI1LTQ0MmItODM3Zi02MzNmMDEyYmMyYjMifQ.yTUIJgqfNh38S71RAAYd-LVnfWFr9pzqNhx83vPPMNk", "shopId": "10005", "itemId": "20005" }
];

export const options = {
  stages: [
    { duration: '30s', target: 5 },  // Use only 5 VUs (we have 5 tokens)
    { duration: '1m30s', target: 5 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    'http_req_duration{type:business}': ['p(95)<600'], // Only business logic
    'errors{type:business}': ['rate<0.05'],
  },
};

export default function () {
  // Each VU gets its own token (no sharing = no rate limit conflicts)
  const userIndex = __VU - 1;
  
  if (userIndex >= TOKENS.length) {
    console.log(`❌ VU ${__VU} has no token (only ${TOKENS.length} tokens available)`);
    return;
  }
  
  const user = TOKENS[userIndex];
  const headers = {
    'Authorization': `Bearer ${user.token}`,
    'Content-Type': 'application/json',
  };

  // Ingest reviews (tagged as business logic)
  const idempotencyKey = `load-${__VU}-${Date.now()}-${__ITER}`;
  const reviewData = {
    reviews: [
      {
        shop_id: user.shopId,
        item_id: user.itemId,
        rating_id: `${Date.now()}${__VU}${__ITER}001`,
        rating_star: 5,
        comment: 'Load test review - excellent!',
        author_username: 'load_tester',
        ctime: Math.floor(Date.now() / 1000),
        has_media: false,
        like_count: 0,
        variation: 'Standard',
      },
      {
        shop_id: user.shopId,
        item_id: user.itemId,
        rating_id: `${Date.now()}${__VU}${__ITER}002`,
        rating_star: 4,
        comment: 'Good quality',
        author_username: 'load_tester',
        ctime: Math.floor(Date.now() / 1000),
        has_media: false,
        like_count: 1,
        variation: 'Premium',
      },
    ],
  };

  let res = http.post(`${BASE_URL}/reviews/ingest`, JSON.stringify(reviewData), {
    headers: { ...headers, 'Idempotency-Key': idempotencyKey },
    tags: { type: 'business' },
  });

  const ingestOk = check(res, {
    'ingest status 200': (r) => r.status === 200,
  }, { type: 'business' });
  errorRate.add(!ingestOk, { type: 'business' });

  sleep(0.5);

  // List reviews (tagged as business logic)
  res = http.get(`${BASE_URL}/products/${user.itemId}/reviews?limit=10`, {
    headers,
    tags: { type: 'business' },
  });
  
  const listOk = check(res, {
    'list reviews success': (r) => r.status === 200,
    'list has data': (r) => r.json('data') !== undefined,
  }, { type: 'business' });
  errorRate.add(!listOk, { type: 'business' });

  sleep(0.5);
}
