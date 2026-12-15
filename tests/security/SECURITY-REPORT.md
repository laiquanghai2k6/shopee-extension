# Security Testing Report
## Shopee Review Analyzer API - Week 15

**Date** 12/12/2026

**Scope** Local HTTP verification, backend regression tests, dependency audit and code review

## Executive Summary

The earlier manual run passed **16/17** checks. The 12 December retest passed **9/9 HTTP checks** on a disposable local stack. After the dependency update, migration and build succeeded and **18/18 backend tests** passed.

Drizzle ORM was upgraded from **0.44.7** to **0.45.4**. The production-only backend audit now reports **0 findings**. The full backend audit reports **7 development dependency findings**, including 2 critical entries. Deployment assessment remains open.

---

## 1. Test Results Summary

### 1.1 Earlier manual test run

| Category | Tests | Passed | Failed | Pass Rate |
|----------|-------|--------|--------|-----------|
| **Authentication & Authorization** | 9 | 9 | 0 | 100% |
| **Input Validation & Injection** | 4 | 4 | 0 | 100% |
| **Rate Limiting** | 2 | 1 | 1 | 50% |
| **Idempotency** | 2 | 2 | 0 | 100% |
| **TOTAL** | **17** | **16** | **1** | **94%** |

### 1.2 Retest and dependency checks

| Evidence | Result |
| --- | --- |
| Backend regression after the update | 18/18 passed, including six E2E cases |
| HTTP verification before the update | 9/9 passed on a local API with PostgreSQL and Redis |
| Backend production npm audit after the update | 0 findings, exit code 0 |
| Backend full npm audit after the update | 7 findings in the development tree, including 2 critical and 5 moderate |
| Extension npm audit on 12 December | 0 findings |
| ZAP and Trivy | Pending execution evidence |

---

## 2. Detailed Findings

### 2.1 Authentication & Authorization (9/9 PASS)

**Strengths:**
- **Password Security:**
  - Minimum 8 characters enforced
  - Bcrypt with cost 12 (strong)
  - Timing attack resistant
- **JWT Security:**
  - Proper signature validation
  - Issuer check (`shopee-reviews-api`)
  - 1-hour expiry enforced
  - Algorithm fixed to HS256 (no confusion attack)
  - Secret min 32 chars enforced
- **Email Validation:**
  - Format validation (Zod schema)
  - Case-insensitive storage
  - Max 320 chars
- **Authorization:**
  - Bearer token required for protected endpoints
  - Invalid/malformed tokens rejected with 401
  - No token = 401 Unauthorized
  - Wrong password = 401

**Test Evidence:**
```bash
✓ Valid registration (201 or 409 if exists)
✓ Password too short rejected (422)
✓ Invalid email rejected (422)
✓ SQL injection handled safely
✓ Login successful, token received
✓ Wrong password rejected (401)
✓ No token rejected (401)
✓ Invalid token rejected (401)
✓ Malformed auth header rejected (401)
```

**Google OAuth Security (Code Review):**
- Token validated with Google API (not just decode)
- Audience (client_id) validation
- Scope check (openid required)
- Email verification check
- No silent account linking in the reviewed flow
- The E2E suite uses mocked Google responses. Live OAuth verification remains pending.

---

### 2.2 Input Validation & Injection (4/4 PASS)

**Strengths:**
- **SQL Injection Prevention:**
  - Typed Drizzle queries and schema validation on the reviewed route
  - ID validation (regex: `^\d{1,40}$`)
  - Invalid IDs rejected with 422
- **XSS Prevention:**
  - JSON API (no HTML rendering)
  - The recorded case checked the API JSON response. Browser rendering requires separate verification.
- **Schema Validation (Zod):**
  - Comprehensive field validation
  - Type checking enforced
  - Length limits enforced
  - Range validation (rating_star: 1-5)
- **Data Limits:**
  - Comment: max 5000 chars
  - Username: max 255 chars
  - Email: max 320 chars
  - Reviews per ingest: 1-50

**Test Evidence:**
```bash
✓ XSS content accepted but stored safely (JSON API)
✓ SQL injection in URL rejected (422 or 400)
✓ Oversized comment rejected (422)
✓ Invalid rating_star rejected (422)
```

**Additional Validation (Code Review):**
- Email format validation
- Numeric constraints (rating_star 1-5, like_count ≥ 0)
- Required field validation
- Array size limits (reviews: 1-50, rating_ids: 1-200)
- Enum validation (sort, has_media)
- Cursor format validation (Base64URL + JSON)

---

### 2.3 Rate Limiting (1/2 PASS)

**Strengths:**
- **Rate Limiting Enforced:**
  - Register: 5 requests/60s per IP
  - Login: 5 requests/60s per IP
  - Google OAuth: 10 requests/60s per IP
  - Ingest: 120 requests/60s per user
  - Returns 429 Too Many Requests
  - Retry-After header present
- **Implementation:**
  - Redis-based rate limiting
  - Per-IP for auth endpoints
  - Per-user for ingest

**Test Evidence:**
```bash
Earlier manual run recorded a 429 response and absent X-RateLimit headers.
The isolated retest began with a fresh Redis counter.
```

The isolated retest returned `200, 200, 200, 200, 200, 429` over six login requests. The sixth response included `Retry-After: 58`.

**Client feedback**
- **Missing detailed rate limit headers**
  - No X-RateLimit-Remaining
  - No X-RateLimit-Limit
  - No X-RateLimit-Reset
  - **Has:** Retry-After (standard HTTP 429)

**Recommendation:**
- **Priority:** Low (optional enhancement)
- **Impact:** User experience (not security)
- **Fix:** Add X-RateLimit-* headers for transparency
- **Status:** Current implementation secure, just less informative

---

### 2.4 Idempotency (2/2 PASS)

**Strengths:**
- **Idempotency-Key Validation:**
  - Format: `^[\w-]{1,128}$`
  - Rejects invalid characters (dots, spaces)
  - Max 128 characters
  - Returns 400 for invalid keys
- **Idempotency Logic:**
  - PostgreSQL advisory locks (race condition prevention)
  - Fingerprint validation (SHA256)
  - Same key + same payload → same response (200 or cached status)
  - Same key + different payload → 409 Conflict
  - 24-hour expiry
  - Location header preserved

**Test Evidence:**
```bash
✓ Invalid Idempotency-Key rejected (400)
✓ Valid Idempotency-Key accepted
```

**Advanced Features (Code Review):**
- Advisory lock per user+key (hashtextextended)
- Automatic expiry after 24 hours
- Prevents duplicate job creation

---

### 2.5 Security Headers (Excellent)

**Found in HTTP Response:**
```
Content-Security-Policy: default-src 'self';...
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Resource-Policy: same-origin
Origin-Agent-Cluster: ?1
Referrer-Policy: no-referrer
Strict-Transport-Security: max-age=31536000; includeSubDomains
X-Content-Type-Options: nosniff
X-DNS-Prefetch-Control: off
X-Download-Options: noopen
X-Frame-Options: SAMEORIGIN
X-Permitted-Cross-Domain-Policies: none
X-XSS-Protection: 0
```

**Analysis:**
- **Helmet.js properly configured**
- **CSP prevents inline scripts**
- **HSTS header** configured with a one-year max age
- **Clickjacking protection** (X-Frame-Options)
- **MIME sniffing disabled**
- **Cross-origin isolation** enabled

---

### 2.6 Dependency security

| Backend audit | Before the update | After the update |
| --- | --- | --- |
| Production dependencies | 1 high finding in Drizzle ORM | 0 findings |
| Full dependency tree | 8 findings | 7 findings, including 2 critical and 5 moderate |

The backend used Drizzle ORM 0.44.7 as a runtime dependency. The manifest and lockfile now pin **0.45.4**, which is outside the affected stable range for CVE-2026-39356. The remaining audit entries are in the development dependency tree, including the Vitest and tinypool entries. [GitHub advisory](https://github.com/advisories/GHSA-gpj5-g38j-94v9) · [Audit summary](npm-audit.txt) · [Full audit JSON](npm-audit-results.json)

---

## 3. Additional Security Features (Code Review)

### 3.1 Cryptography

**Password Hashing:**
- Bcrypt with cost 12 (strong, slow hash)
- No plaintext storage
- Rainbow table resistant
- Timing attack resistant (constant-time comparison)

**JWT:**
- HS256 algorithm (no algorithm confusion)
- Secret min 32 characters enforced
- Issuer validation
- 1-hour expiry
- Subject (user ID) validation

**Random Values:**
- Idempotency fingerprint (SHA256)
- UUID for review IDs (database-generated)

### 3.2 Error Handling

**Secure Error Messages:**
- No stack traces leaked
- Generic messages ("Invalid or expired token")
- No internal paths exposed
- Login uses the same 401 for unknown emails and incorrect passwords.

**HTTP Status Codes:**
- 400: Bad Request
- 401: Unauthorized
- 404: Not Found
- 409: Conflict
- 422: Unprocessable Entity
- 429: Too Many Requests

### 3.3 Business Logic Security

**Product Consistency:**
- All reviews must belong to same product
- shop_id cannot change for existing product
- item_id validation

**Analysis Constraints:**
- Max 200 reviews per analysis
- Max 50 reviews per star rating
- rating_ids must exist in database
- rating_ids must belong to correct product

**Review Deduplication:**
- Same rating_id ingested twice → counted as duplicate
- No duplicate rows in database

---

## 4. Local retest evidence

| Control | Observed result |
| --- | --- |
| Authentication | Registration response omitted password fields. A protected route returned `401` without credentials. |
| Object ownership | The analysis owner received `200`. A second test account received `403` for the same analysis. |
| Input and idempotency | An empty review batch returned `422`. An identical replay retained one review. A changed request with the same key returned `409`. |
| CORS and Helmet | The configured extension origin received the allow header. The unlisted origin lacked that header. The response included CSP and `X-Content-Type-Options`. |
| Rate limiting and logging | A fresh login counter allowed five requests and returned `429` with `Retry-After` on the sixth. The matched telemetry contained request ID, method, route, status and duration and recorded `401`, `403`, `422` and `429`. |

The runtime checks above were performed before the package update. Migration, build and the complete backend regression suite were repeated after the update.

## 5. Open actions

- Address the remaining development dependency findings and rerun the full audit and backend tests.
- Record live Google OAuth and passive API and container scan evidence when verifying a deployment environment.
- Add a server-verified authentication control for the collector route or disable that route before publishing the API. Detailed rate limit headers remain an optional client improvement.

## 6. Collector deployment boundary

`POST /api/v1/reviews/archive` writes review files and checks the collector extension's `Origin`. The reviewed Docker Compose configuration binds the backend to `127.0.0.1:8000`. The route rejects requests when the collector extension ID is unset, including in the reviewed local configuration. Keep the collector route within the local setup until a public deployment has a separate authentication control. [Archive controller](../../backend/src/archive.ts) · [Docker Compose](../../docker-compose.yml)

## 7. Conclusion

The local checks provide evidence for authentication, authorization, input validation, rate limits, telemetry and the other controls listed above. The production dependency audit showed zero findings after the Drizzle update. The OWASP review and production deployment assessment remain open.

---

## 8. Test Evidence Files

- [Manual security test script](manual-tests.sh)
- [Post-update audit summary](npm-audit.txt) and [full audit JSON](npm-audit-results.json)
- [Backend E2E tests](../../backend/test/api.e2e.test.ts)

The post-update backend verification ran the migration, test suite and TypeScript build. Dependency checks ran against the backend lockfile.

~~~bash
npm --prefix backend audit --package-lock-only
npm --prefix backend audit --package-lock-only --omit=dev
~~~

---

## 9. References

**Testing Standards:**
- OWASP Top 10 (2021): https://owasp.org/Top10/
- OWASP API Security: https://owasp.org/www-project-api-security/
- CWE Top 25: https://cwe.mitre.org/top25/

**Tools Used:**
- curl - HTTP client
- jq - JSON processor
- npm audit - Dependency scanner
- Manual code review

---

**Report Version:** 1.1

**Author:** Security Testing Team  
**Date:** 12/12/2026  
**Classification:** Internal Use  
**Next Review:** Before production deployment

---

## Appendix A: Earlier manual test output

```
=========================================
Security Testing - Shopee Review API
=========================================

=== 1. Authentication & Authorization ===
✓ PASS: Valid registration (201 or 409 if exists)
✓ PASS: Password too short rejected (422)
✓ PASS: Invalid email rejected (422)
✓ PASS: SQL injection handled safely
✓ PASS: Login successful, token received
✓ PASS: Wrong password rejected (401)
✓ PASS: No token rejected (401)
✓ PASS: Invalid token rejected (401)
✓ PASS: Malformed auth header rejected (401)

=== 2. Input Validation & Injection ===
✓ PASS: XSS content accepted but stored safely (JSON API)
✓ PASS: SQL injection in URL rejected (422 or 400)
✓ PASS: Oversized comment rejected (422)
✓ PASS: Invalid rating_star rejected (422)

=== 3. Rate Limiting ===
✓ PASS: Rate limit enforced at request 2 (429)
✗ FAIL: Should include X-RateLimit headers

=== 4. Idempotency ===
✓ PASS: Invalid Idempotency-Key rejected (400)
✓ PASS: Valid Idempotency-Key accepted

=========================================
SECURITY TEST SUMMARY
=========================================
Total Tests:  17
Passed:       16
Failed:       1

Pass Rate: 94%
```

---

**END OF REPORT**
