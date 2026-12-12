# Security Testing Plan
## Shopee Review Analyzer API - Week 15

---

## Overview

**Scope:** Complete security audit covering OWASP Top 10 and industry best practices

**Approach:** 
1. Manual testing with curl/Postman
2. Automated security scanning (OWASP ZAP)
3. Code review for vulnerabilities
4. Penetration testing scenarios

**Timeline:** 2-3 days (learned from performance testing - thorough is better than fast)

---

## Testing Categories

### 1. Authentication & Authorization (A01:2021 - Broken Access Control)

#### Test Cases:

**A1.1: JWT Token Security**
- Token expiry (should be 1 hour)
- Token validation (invalid signature, expired, malformed)
- Token claims validation (issuer, algorithm, subject)
- No token in Bearer header → 401
- Token reuse after logout (if implemented)

**A1.2: Password Security**
- Minimum 8 characters enforced
- Bcrypt with cost 12 (from code: `hash(data.password, 12)`)
- Password validation on login
- Timing attack resistance (bcrypt constant-time)

**A1.3: Google OAuth Security**
- Token validation with Google API
- Audience (client_id) validation
- Scope validation (openid required)
- Email verification check
- No silent account linking (security feature)
- Invalid Google token → 401

**A1.4: Authorization**
- Users can only create analyses for their own account
- Users cannot access other users' analyses
- Bearer token required for protected endpoints

---

### 2. Input Validation (A03:2021 - Injection)

#### Test Cases:

**A2.1: SQL Injection**
- Product ID injection: `' OR '1'='1`
- Email injection: `admin' --`
- Review comment injection: `'; DROP TABLE reviews; --`
- Cursor injection: `{"t":"2024-01-01","id":"' OR '1'='1"}`
- Query parameter injection: `rating_star=1 OR 1=1`

**A2.2: Schema Validation (Zod)**
- Invalid email format
- Password too short (<8 chars)
- Email too long (>320 chars)
- Invalid review fields (missing required, wrong types)
- Array limits (reviews: 1-50, rating_ids: 1-200)
- String length limits (comment: 5000, username: 255)
- Invalid enums (sort, has_media, rating_star)

**A2.3: NoSQL/Command Injection**
- Redis key injection (Idempotency-Key with special chars)
- Invalid Idempotency-Key format → 400

**A2.4: XSS Prevention**
- HTML in comment field
- JavaScript in comment field
- Script tags in product_title
- Event handlers in author_username

---

### 3. Rate Limiting (A04:2021 - Insecure Design)

#### Test Cases:

**A3.1: Register Rate Limit**
- 5 requests/60s per IP
- 6th request → 429 Too Many Requests
- Rate limit resets after 60s
- Different IPs have independent limits

**A3.2: Login Rate Limit**
- 5 requests/60s per IP
- Prevents brute force attacks

**A3.3: Google OAuth Rate Limit**
- 10 requests/60s per IP

**A3.4: Ingest Rate Limit**
- 120 requests/60s per user
- Per-user (not per-IP) limit

**A3.5: Rate Limit Headers**
- `X-RateLimit-Remaining` present
- Correct countdown

---

### 4. Idempotency & Concurrency (A04:2021 - Insecure Design)

#### Test Cases:

**A4.1: Idempotency-Key Validation**
- Valid format: `^[\w-]{1,128}$`
- Invalid chars (dots, spaces) → 400
- Too long (>128) → 400

**A4.2: Idempotency Replay**
- Same key + same payload → same response
- Same key + different payload → 409 Conflict
- Expired key (>24h) can be reused
- Location header preserved

**A4.3: Advisory Lock (PostgreSQL)**
- Concurrent requests with same key → no race condition
- Lock released after transaction

**A4.4: Review Deduplication**
- Same rating_id ingested twice → counted as duplicate
- No duplicate rows in database

---

### 5. Data Validation & Business Logic (A03:2021 - Injection)

#### Test Cases:

**A5.1: Product Consistency**
- All reviews must belong to same product
- item_id mismatch → 422
- shop_id mismatch → 422
- Product ownership (shop_id cannot change)

**A5.2: Analysis Constraints**
- rating_ids must exist in database
- rating_ids must belong to correct product
- Max 200 reviews per analysis
- Max 50 reviews per star rating
- requested_total >= rating_ids.length

**A5.3: Review Limits**
- Max 50 reviews per ingest
- Comment max 5000 chars
- Username max 255 chars
- Variation max 255 chars

**A5.4: Numeric Constraints**
- rating_star: 1-5 only
- ctime: positive integer
- like_count: non-negative
- price_vnd: non-negative

---

### 6. Error Handling & Information Disclosure (A05:2021 - Security Misconfiguration)

#### Test Cases:

**A6.1: Error Messages**
- No stack traces in production
- No internal paths disclosed
- Generic error messages (not "user X not found")
- 401: "Invalid or expired token" (not "JWT signature mismatch")

**A6.2: HTTP Status Codes**
- 400: Bad Request (validation errors)
- 401: Unauthorized (auth failures)
- 403: Forbidden (not implemented yet?)
- 404: Not Found (product/analysis)
- 409: Conflict (duplicate email, idempotency mismatch)
- 422: Unprocessable Entity (schema validation)
- 429: Too Many Requests (rate limit)

**A6.3: Sensitive Data Exposure**
- Password never returned in responses
- JWT secret not exposed
- Google client secret not exposed
- Database credentials not exposed

---

### 7. Cryptography (A02:2021 - Cryptographic Failures)

#### Test Cases:

**A7.1: Password Hashing**
- Bcrypt with cost 12 (strong)
- No plaintext passwords stored
- Rainbow table resistance

**A7.2: JWT Security**
- HS256 algorithm (symmetric signing)
- Secret min 32 characters enforced
- Issuer validation
- Expiry enforced (1 hour)
- No algorithm confusion (only HS256 allowed)

**A7.3: Random Values**
- rating_id uniqueness (UUID from database)
- Idempotency fingerprint (SHA256)

---

### 8. API Security Best Practices

#### Test Cases:

**A8.1: Content-Type Validation**
- POST with wrong Content-Type → 415?
- JSON parsing errors → 400

**A8.2: HTTP Methods**
- GET on POST endpoint → 405
- POST on GET endpoint → 405

**A8.3: CORS (if implemented)**
- Origin validation
- Credentials handling

**A8.4: Caching**
- Cache-Control: private (no public caching)
- ETag validation
- 304 Not Modified

---

### 9. Denial of Service (DoS) Prevention

#### Test Cases:

**A9.1: Request Size Limits**
- Max 50 reviews per request
- Comment max 5000 chars (prevents memory exhaustion)
- Large JSON payload → 413 or 400

**A9.2: Rate Limiting**
- All endpoints rate-limited
- Prevents resource exhaustion

**A9.3: Complexity Limits**
- Max 100 items per list page
- Pagination required for large datasets
- Analysis queue (async processing)

---

### 10. Third-Party Integration Security

#### Test Cases:

**A10.1: Google OAuth**
- Token validation with Google (not just decode)
- Audience validation
- Expiry validation
- Network timeout handling
- Invalid response handling

**A10.2: Redis**
- Connection security (if password set)
- Key namespace isolation

**A10.3: PostgreSQL**
- Connection pooling limits
- Query timeout
- Prepared statements (Drizzle ORM)

---

## Tools & Technologies

### Manual Testing:
- **curl** - Command-line testing
- **Postman** - API client with collections
- **jq** - JSON processing

### Automated Scanning:
- **OWASP ZAP** - Dynamic application security testing
- **Trivy** - Container vulnerability scanning
- **npm audit** - Dependency vulnerability check

### Code Analysis:
- **ESLint** - Static code analysis
- **SonarQube** (optional) - Code quality & security

---

## Success Criteria

### Must Have (Critical):
1. No SQL injection vulnerabilities
2. No authentication bypass
3. No sensitive data exposure
4. Rate limiting enforced
5. Input validation comprehensive
6. JWT security validated
7. Password security verified

### Should Have (High):
1. XSS prevention validated
2. Idempotency working correctly
3. Error messages secure
4. DoS prevention effective
5. CORS configured (if needed)

### Nice to Have (Medium):
1. OWASP ZAP scan <10 medium findings
2. Dependency vulnerabilities <5 high
3. Security headers present
4. Logging & monitoring adequate

---

## Test Execution Plan

### Phase 1: Setup (30 min)
1. Install testing tools (ZAP, Trivy)
2. Create test accounts
3. Prepare test data
4. Document API endpoints

### Phase 2: Manual Testing (4 hours)
1. Authentication & Authorization (1h)
2. Input Validation & Injection (1.5h)
3. Rate Limiting & Idempotency (1h)
4. Business Logic & Edge Cases (0.5h)

### Phase 3: Automated Scanning (2 hours)
1. OWASP ZAP baseline scan
2. OWASP ZAP active scan
3. Trivy container scan
4. npm audit

### Phase 4: Penetration Testing (2 hours)
1. Privilege escalation attempts
2. Data exposure attempts
3. Business logic bypass attempts
4. DoS attempts (controlled)

### Phase 5: Reporting (1 hour)
1. Compile findings
2. Classify severity (Critical/High/Medium/Low)
3. Create SECURITY-REPORT.md
4. Recommend fixes

**Total:** ~10 hours (spread over 2-3 days with breaks)

---

## Deliverables

1. **SECURITY-REPORT.md** - Comprehensive findings
2. **Test scripts** - Reusable security tests
3. **ZAP report** - Automated scan results
4. **Fix recommendations** - Prioritized action items
5. **Security grade** - Overall security posture (A/B/C/D/F)

---

## Notes

- All tests run against **local development environment** (`http://localhost:8000`)
- **DO NOT test against production** without authorization
- Document all findings **responsibly** (no public disclosure before fixes)
- Some tests may trigger rate limits (expected behavior)
- Use dedicated test accounts (not real user data)

---

## References

- [OWASP Top 10 (2021)](https://owasp.org/Top10/)
- [OWASP API Security Top 10](https://owasp.org/www-project-api-security/)
- [CWE Top 25](https://cwe.mitre.org/top25/)
- [NIST Cybersecurity Framework](https://www.nist.gov/cyberframework)

