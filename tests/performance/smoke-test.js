import http from 'k6/http';
import { check, sleep } from 'k6';
import { Rate } from 'k6/metrics';

const errorRate = new Rate('errors');
const BASE_URL = 'http://localhost:8000/api/v1';

export const options = {
  vus: 1,
  iterations: 1,
  thresholds: {
    'http_req_duration': ['p(95)<600'], // Relaxed threshold
    'errors': ['rate<0.1'],
  },
};

export default function () {
  const userId = `smoke_${Date.now()}`;
  const email = `${userId}@test.com`;
  const password = 'test1234';

  // 1. Register
  let res = http.post(`${BASE_URL}/auth/register`, JSON.stringify({
    email: email,
    password: password,
  }), {
    headers: { 'Content-Type': 'application/json' },
  });

  const registerOk = check(res, {
    'register success': (r) => r.status === 201,
  });
  errorRate.add(!registerOk);

  if (!registerOk) {
    console.log(`❌ Register failed: ${res.status} ${res.body}`);
    return;
  }

  sleep(0.5);

  // 2. Login
  res = http.post(`${BASE_URL}/auth/login`, JSON.stringify({
    email: email,
    password: password,
  }), {
    headers: { 'Content-Type': 'application/json' },
  });

  const loginOk = check(res, {
    'login success': (r) => r.status === 200,
  });
  errorRate.add(!loginOk);

  if (!loginOk) {
    console.log(`❌ Login failed: ${res.status} ${res.body}`);
    return;
  }

  const token = res.json('access_token'); // API trả 'access_token', không phải 'token'
  const headers = {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };

  sleep(0.5);

  // 3. Ingest reviews (đúng schema API - ID phải là số string)
  const idempotencyKey = `smoke-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
  const reviewData = {
    reviews: [
      {
        shop_id: '12345',
        item_id: '67890',
        rating_id: `${Date.now()}001`,
        rating_star: 5,
        comment: 'Smoke test review 1',
        author_username: 'smoke_tester',
        ctime: Math.floor(Date.now() / 1000),
        has_media: false,
        like_count: 0,
        variation: 'Standard',
      },
      {
        shop_id: '12345',
        item_id: '67890',
        rating_id: `${Date.now()}002`,
        rating_star: 4,
        comment: 'Smoke test review 2',
        author_username: 'smoke_tester',
        ctime: Math.floor(Date.now() / 1000),
        has_media: false,
        like_count: 0,
        variation: 'Premium',
      },
    ],
  };

  res = http.post(`${BASE_URL}/reviews/ingest`, JSON.stringify(reviewData), {
    headers: {
      ...headers,
      'Idempotency-Key': idempotencyKey,
    },
  });

  const ingestOk = check(res, {
    'ingest status 200': (r) => r.status === 200, // FIX: API trả 200, không phải 202
  });
  errorRate.add(!ingestOk);

  if (!ingestOk) {
    console.log(`❌ Ingest failed: ${res.status} ${res.body}`);
    return;
  }

  sleep(0.5);

  // 4. List reviews (đúng endpoint: /products/:itemId/reviews)
  res = http.get(`${BASE_URL}/products/67890/reviews?limit=10`, { headers });
  
  const listOk = check(res, {
    'list reviews status 200': (r) => r.status === 200,
    'list reviews has data field': (r) => r.json('data') !== undefined, // FIX: field là 'data'
  });
  errorRate.add(!listOk);

  if (!listOk) {
    console.log(`❌ List reviews failed: ${res.status} ${res.body}`);
    return;
  }

  sleep(0.5);

  console.log('✅ Smoke test completed successfully');
}
