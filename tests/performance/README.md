# Performance Testing Suite

## ⚠️ Important: 
$env:ACCOUNTS="5"
$env:MAX_USERS="500"
$env:STEP_USERS="50"
$env:STEP_SECONDS="120"
$env:ANALYSIS_USERS="5"
$env:ANALYSIS_REVIEWS="50"
locust -f tests/performance/locustfile.py --headless --host http://127.0.0.1:8000 --csv tests/performance/results/step500 --html tests/performance/results/step500.html
### Token Expiry
JWT tokens have **1 hour expiry**. If tokens are expired, tests will fail with 401 errors.

### How to Refresh Tokens

**Before running tests**, always create fresh tokens:

```bash
cd tests/performance

# Create fresh tokens (saves to tokens.json)
./create-tokens.sh > tokens.json

# Tokens are now in tokens.json - scripts will use them automatically
# No need to update scripts manually!

# Run tests
k6 run smoke-test.js
k6 run load-test-short.js
```

**Note:** Scripts read from `tokens.json` file (not hardcoded anymore)

### Why This Approach?

**Problem:** Performance tests need many concurrent users, but API has rate limits (5 register/60s).

**Solution:** Pre-create tokens once, reuse in all tests.

**Benefits:**
- ✅ No rate limit conflicts
- ✅ Faster test execution
- ✅ Each VU has dedicated token
- ✅ Repeatable tests

### Token Format

**⚠️ IMPORTANT:** Tokens are stored in `tokens.json` but **must be manually copied** into test scripts.

**Why?** k6 doesn't support reading JSON files directly in browser/cloud mode.

**How to update tokens:**

1. **Create fresh tokens:**
   ```bash
   ./create-tokens.sh > tokens.json
   ```

2. **Copy tokens into scripts:**
   - Open `tokens.json`
   - Copy the entire array `[{...}, {...}, ...]`
   - Replace `const TOKENS = [...]` in each test script

**OR use the update script:**
```bash
./update-all-tokens.sh  # Automatically updates all scripts from tokens.json
```

**Token structure in scripts:**
```javascript
const TOKENS = [
  { "token": "eyJ...", "shopId": "10001", "itemId": "20001" },
  // ... 4 more tokens
];
```

**⚠️ Tokens expire after 1 hour!** Run `./create-tokens.sh > tokens.json` before each test session.

---

## Test Files

### Working Tests:
- ✅ `smoke-test.js` - Basic functionality (1 VU)
- ✅ `load-test-short.js` - Load test (5 VU, 2.5 min)
- ✅ `stress-test-short.js` - Stress test (5 VU, 2.5 min)
- ✅ `stress-test.js` - Stress test long (5 VU, 5 min)
- ✅ `spike-test.js` - Spike load (5 VU)
- ✅ `soak-test-short.js` - Endurance (5 VU, 10 min)
- ✅ `soak-test.js` - Endurance long (5 VU, 1 hour)
- ✅ `scalability-test.js` - Scalability (5 VU)

### Utilities:
- `create-tokens.sh` - Creates 5 fresh tokens
- `update-all-tokens.sh` - Updates all test scripts with tokens
- `prepare-tokens.js` - K6 version of token creator

---

## Running Tests

### Quick Start (Smoke + Load):
```bash
# Refresh tokens first
./create-tokens.sh
./update-all-tokens.sh

# Run tests
k6 run smoke-test.js
k6 run load-test-short.js
```

### Full Suite:
```bash
# Smoke (3s)
k6 run smoke-test.js

# Load (2.5 min)
k6 run load-test-short.js

# Stress (2.5 min)
k6 run stress-test-short.js

# Spike (4 min)
k6 run spike-test.js

# Soak short (10 min)
k6 run soak-test-short.js

# Stress long (5 min)
k6 run stress-test.js

# Soak long (1 hour)
k6 run soak-test.js

# Scalability (9 min)
k6 run scalability-test.js
```

---

## Troubleshooting

### 401 Unauthorized Errors
**Cause:** Tokens expired (> 1 hour old)  
**Fix:** Run `./create-tokens.sh` and `./update-all-tokens.sh`

### 429 Rate Limit Errors
**Cause:** Too many requests to same endpoint  
**Fix:** This should NOT happen with pre-created tokens. Check if auth is happening in test loop.

### 404 Not Found
**Cause:** Product doesn't exist yet  
**Fix:** Each VU creates its own product on first ingest. Subsequent requests should work.

### Setup Validation Errors
**Cause:** Not enough tokens in TOKENS array  
**Fix:** Ensure all 5 tokens are present and valid

---

## Architecture

### Token-based Approach:
```
┌─────────────────┐
│ create-tokens.sh│  Creates 5 test accounts
└────────┬────────┘
         │ produces
         ▼
┌─────────────────┐
│  5 JWT tokens   │  Valid for 1 hour
└────────┬────────┘
         │ used by
         ▼
┌─────────────────┐
│  Test Scripts   │  Each VU gets 1 token
└─────────────────┘
  ├─ VU 1 → Token 1 → Product 20001
  ├─ VU 2 → Token 2 → Product 20002
  ├─ VU 3 → Token 3 → Product 20003
  ├─ VU 4 → Token 4 → Product 20004
  └─ VU 5 → Token 5 → Product 20005
```

### No Resource Conflicts:
- Each VU has dedicated token (no 429 errors)
- Each VU uses own product ID (no data conflicts)
- Zero auth requests during test (fast + reliable)

---

## Results

See `results/PERFORMANCE-COMPLETE.md` for final results:
- ✅ Smoke: 100% success
- ✅ Load: 100% success, p95=22ms
- ✅ 0% error rate
