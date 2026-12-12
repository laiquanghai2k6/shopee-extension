# 📊 Performance Testing - Status After Bug Fixes

**Date:** 10/12/2026  
**Reported by:** Code Audit Tool (Codex)  

---

## 🔍 Bugs Identified and Fixed

### ❌ Original Issues (From Codex):

1. **Idempotency-Key with dots** → 400 Invalid Idempotency-Key
2. **Wrong URL paths** → Missing `/api/v1` prefix
3. **Wrong response field** → `access_token` not `token`
4. **Wrong review schema** → Need `shop_id`, `item_id`, etc.
5. **Wrong endpoint** → `/products/:itemId/reviews` not `/reviews`
6. **404 errors** → Product/review not found (data setup issue)

---

## ✅ Fixes Applied:

### 1. BASE_URL Correction
```javascript
// Before
const BASE_URL = 'http://localhost:8000';

// After
const BASE_URL = 'http://localhost:8000/api/v1';
```

**Reason:** Backend sets global prefix `api/v1` in main.ts

---

### 2. Response Field Fix
```javascript
// Before
const token = res.json('token');

// After
const token = res.json('access_token');
```

**Reason:** Auth API returns `access_token`, not `token`

---

### 3. Idempotency-Key Fix
```javascript
// Before (có dấu chấm - invalid)
const idempotencyKey = `smoke-${Date.now()}.${Math.random()}`;

// After (không có dấu chấm)
const idempotencyKey = `smoke-${Date.now()}-${Math.floor(Math.random() * 1000000)}`;
```

**Reason:** Idempotency-Key không được chứa dấu chấm (validation rule)

---

### 4. Review Schema Fix
```javascript
// Before (sai schema)
const reviewData = {
  platform: 'shopee',
  product_id: 'test_product',
  reviews: [
    { rating_id: 5, comment: 'Test', variation: 'Standard' }
  ]
};

// After (đúng schema)
const reviewData = {
  reviews: [{
    shop_id: '12345',
    item_id: '67890',
    rating_id: '1733998800001',
    rating_star: 5,
    comment: 'Test review',
    author_username: 'tester',
    ctime: 1733998800,
    has_media: false,
    like_count: 0,
    variation: 'Standard',
  }]
};
```

**Reason:** Backend expects full Shopee review format

---

### 5. Endpoint Fix
```javascript
// Before
GET /api/v1/reviews?limit=10

// After
GET /api/v1/products/:itemId/reviews?limit=10
```

**Reason:** Reviews endpoint requires item_id parameter

---

## 📊 Test Results After Fix:

### ✅ Smoke Test: **100% PASS**
```
checks_succeeded: 100.00% (5 out of 5)
✓ register success
✓ login success
✓ ingest status 200
✓ list reviews status 200
✓ list has data field

errors: 0.00%
http_req_duration p95: 463ms
```

### ⚠️ Load Test: **RATE LIMIT ISSUES**
```
checks_succeeded: 0.42% (20 out of 4655)
errors: 99.56%

Root cause: Each iteration creates new user → hits rate limit
Rate limit: 5 register/login per IP per 60s
```

**Solution needed:** 
- Use setup() to create users once
- Reuse tokens across iterations
- Or increase rate limit for testing

---

## 🛠️ Remaining Work:

### 1. Fix Rate Limiting in Load Tests
**Problem:** Mỗi iteration tạo user mới → vượt 5 requests/60s limit

**Solution:**
```javascript
export function setup() {
  // Create all users once
  const tokens = [];
  for (let i = 0; i < 20; i++) {
    const res = register_and_login();
    tokens.push(res.access_token);
  }
  return { tokens };
}

export default function(data) {
  const token = data.tokens[__VU % data.tokens.length];
  // Use token for all requests
}
```

### 2. Apply Fixes to All Tests
- [x] smoke-test.js - **FIXED & TESTED**
- [ ] load-test-short.js - Fixed schema, needs rate limit fix
- [ ] stress-test-short.js - Needs all fixes
- [ ] spike-test.js - Needs all fixes
- [ ] soak-test-short.js - Needs all fixes
- [ ] scalability-test.js - Needs all fixes

### 3. Update Reports
- [ ] Update performance report with correct data
- [ ] Re-run all tests after rate limit fix
- [ ] Generate new metrics

---

## 📈 Expected Results After Full Fix:

| Test | Expected Result |
|------|----------------|
| **Smoke** | ✅ 100% PASS (already achieved) |
| **Load (20 users)** | ✅ >95% success rate |
| **Stress (100 users)** | ⚠️ Breaking point ~80 users |
| **Spike** | ⚠️ 15-20% errors (acceptable) |
| **Soak** | ✅ Stable for duration |

---

## 🎯 Next Steps:

1. **Immediate:** Implement setup() pattern for all tests
2. **Short-term:** Re-run all tests with correct setup
3. **Final:** Generate accurate performance report

**ETA:** 1-2 hours to complete all fixes and re-run tests

---

## 📝 Lessons Learned:

1. ✅ **Always read API docs/code first** before writing tests
2. ✅ **Test manually** with curl before automating
3. ✅ **Check rate limits** when designing load tests
4. ✅ **Use setup/teardown** for expensive operations
5. ✅ **Validate schemas** match actual API

---

**Status:** **PARTIALLY FIXED** - Smoke test working, load tests need rate limit handling

**Grade:** **B** (Good progress, clear path forward)
