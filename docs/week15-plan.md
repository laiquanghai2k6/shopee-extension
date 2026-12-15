# Kế hoạch Tuần 15 — Performance và Security Testing

**Ngày:** 10/12/2026  
**Phạm vi:** Đánh giá hiệu năng và bảo mật API trước khi triển khai

---

## 1. Performance Testing

### 1.1 Mục tiêu

Xác định khả năng chịu tải của API ở các mức độ khác nhau: smoke test kiểm tra cấu hình cơ bản, load test đo throughput và latency ở mức tải dự kiến, stress test tìm giới hạn hệ thống, spike test kiểm tra phản ứng với tăng tải đột ngột, soak test đánh giá độ ổn định dài hạn.

### 1.2 Công cụ và phương pháp

Sử dụng k6 để tạo virtual users và đo đạc các chỉ số. Mỗi kịch bản test cần token JWT hợp lệ; để tránh rate limit khi tạo token trong quá trình test, cần tạo trước một tập token và phân phối cho từng VU. Script tạo token sẽ gọi POST /auth/register với các tài khoản test riêng biệt, lưu access_token vào file JSON, sau đó các test script đọc token từ file này thay vì đăng nhập lại trong vòng lặp.

### 1.3 Kịch bản test

| Loại test | VU | Thời gian | Mục đích |
|-----------|----|-----------| ---------|
| Smoke | 1 | 3s | Kiểm tra flow cơ bản |
| Load | 5 | 2.5 phút | Đo throughput và latency ở tải thường |
| Stress | 5 | 5 phút | Tìm điểm phá vỡ hệ thống |
| Spike | 1→5→1 | 4 phút | Kiểm tra xử lý tăng giảm đột ngột |
| Soak | 5 | 1 giờ | Đánh giá memory leak và ổn định |

Giới hạn 5 VU đồng thời do rate limit register (5 request/60s per IP). Mỗi VU sẽ dùng một token riêng và một product ID riêng để tránh xung đột dữ liệu.

### 1.4 Chỉ số quan trọng

Latency p95 cần dưới 100ms cho các endpoint đọc, dưới 500ms cho endpoint ingest. Throughput cần đạt tối thiểu 10 req/s với 5 VU. Error rate phải dưới 1% trong tất cả test. Nếu không đạt, cần tối ưu query database, thêm index, hoặc tăng connection pool.

### 1.5 Xử lý rate limit

API có rate limit cho register (5/60s), login (5/60s), ingest (120/60s). Để performance test không bị chặn, cần:
- Tạo trước 5 tài khoản test và 5 token JWT
- Mỗi VU đọc một token riêng từ file tokens.json
- Token hợp lệ trong 1 giờ, cần refresh trước mỗi lần chạy test
- Script create-tokens.sh tự động tạo token mới
- Script update-all-tokens.sh cập nhật tất cả test files

---

## 2. Security Testing

### 2.1 Phạm vi kiểm tra

Áp dụng OWASP Top 10 (2021) và OWASP API Security Top 10. Tập trung vào: authentication bypass, injection attacks, rate limiting, idempotency, error disclosure, cryptography, dependencies vulnerabilities.

### 2.2 Phương pháp test

Manual testing với curl để kiểm tra từng endpoint. Automated testing với npm audit cho dependency scan. Code review để xác minh implementation của các security controls. Không dùng penetration testing tools tự động (OWASP ZAP, Burp Suite) trong giai đoạn này để tránh false positives và tập trung vào các vấn đề thực tế.

### 2.3 Authentication và Authorization

Kiểm tra JWT signature validation, expiry enforcement, issuer check. Test password hashing với bcrypt cost 12. Xác minh Google OAuth token validation với Google API thực tế, không chỉ decode JWT. Thử truy cập endpoint protected mà không có token, với token expired, với token invalid signature. Kiểm tra users không thể truy cập analyses của người khác.

### 2.4 Input Validation và Injection

Test SQL injection ở các parameter: email, product ID, review comment. API dùng Drizzle ORM với prepared statements nên không có SQL injection vector, nhưng cần verify bằng test thực tế. Kiểm tra XSS trong comment field; vì API trả JSON không render HTML nên XSS risk thấp, nhưng vẫn cần test. Xác minh schema validation với Zod: password quá ngắn, email sai format, rating_star ngoài 1-5, comment quá 5000 ký tự phải bị reject với 422.

### 2.5 Rate Limiting

Xác nhận rate limit được enforce: register thứ 6 trong 60s phải trả 429, ingest thứ 121 trong 60s phải trả 429. Kiểm tra Retry-After header có xuất hiện trong 429 response. Test rate limit per IP cho auth endpoints và per user cho ingest endpoint. Xác minh rate limit reset sau window time.

### 2.6 Idempotency

Test Idempotency-Key validation: key với ký tự không hợp lệ (dấu chấm, khoảng trắng) phải bị reject với 400. Gửi cùng key với cùng payload hai lần phải trả cùng response. Gửi cùng key với payload khác phải trả 409 Conflict. Xác minh PostgreSQL advisory lock ngăn race condition khi nhiều request cùng key đến đồng thời.

### 2.7 Dependency Security

Chạy npm audit để tìm vulnerabilities trong dependencies. Phân biệt production dependencies (cần fix ngay) và dev dependencies (có thể delay). Ưu tiên fix các vulnerability High và Critical trong production. Upgrade drizzle-orm nếu có SQL injection vulnerability.

### 2.8 Error Handling

Xác minh API không leak stack trace hoặc internal path trong error response. Error message phải generic: "Invalid or expired token" thay vì "JWT signature mismatch with key X". Status code phải đúng: 400 Bad Request, 401 Unauthorized, 404 Not Found, 409 Conflict, 422 Unprocessable Entity, 429 Too Many Requests.

### 2.9 Cryptography

Kiểm tra bcrypt cost 12 trong code (không test bằng API vì không thể reverse hash). Xác minh JWT dùng HS256 algorithm và enforce issuer check. Secret phải tối thiểu 32 ký tự. Token expiry phải được enforce (1 giờ).

---

## 3. Tiêu chí đạt yêu cầu

### 3.1 Performance

- Smoke test: 100% success rate
- Load test: p95 latency < 100ms, error rate < 1%, throughput > 10 req/s
- Stress test: Xác định được breaking point, hệ thống recover sau khi tải giảm
- Spike test: Latency tăng < 2x khi spike, không có error
- Soak test: Không có memory leak, latency stable trong 1 giờ

### 3.2 Security

- Authentication: Tất cả test case về JWT, password, OAuth phải pass
- Injection: Không có SQL injection, XSS được handle an toàn
- Rate limiting: Enforce đúng limit, trả 429 khi vượt
- Idempotency: Key validation đúng, same key + same payload = same response
- Dependencies: 0 High/Critical vulnerability trong production dependencies
- Error handling: Không leak internal information
- Overall: Pass rate >= 90% trên tất cả test cases

---

## 4. Rủi ro và giải pháp

### 4.1 Rate limit ảnh hưởng test

Vấn đề: Không thể test > 5 concurrent users vì register limit 5/60s.

Giải pháp: Pre-create tokens trước khi chạy test. Script create-tokens.sh tạo 5 tokens, lưu vào tokens.json, test scripts đọc từ file này. Token valid 1 giờ, cần refresh trước mỗi test session.

### 4.2 JWT expiry trong long-running tests

Vấn đề: Soak test chạy 1 giờ, token expire sau 1 giờ.

Giải pháp: Tạo token mới ngay trước khi chạy soak test. Hoặc giảm soak test xuống 30 phút để token không expire giữa chừng.

### 4.3 Database state ảnh hưởng test

Vấn đề: Test tạo data trong database, chạy lại test có thể fail vì duplicate data.

Giải pháp: Mỗi lần test dùng email khác nhau (thêm timestamp vào email). Hoặc reset database trước mỗi test run. Hoặc test script handle 409 Conflict khi email đã tồn tại.

### 4.4 Server restart trong test

Vấn đề: tsx watch auto-reload khi edit file, gây 500 error nếu request đến lúc server restarting.

Giải pháp: Không edit code trong khi chạy test. Hoặc dùng built version (npm run build && npm start) thay vì tsx watch.

---

## 5. Timeline

**Ngày 1 (10/12):**
- Setup k6 và viết test scripts
- Tạo token management system
- Chạy smoke và load test
- Fix bugs nếu có

**Ngày 2 (11/12):**
- Chạy stress, spike, soak tests
- Analyze performance metrics
- Viết performance report

**Ngày 3 (12/12):**
- Manual security testing
- npm audit và dependency upgrade
- Code review cho security controls
- Viết security report

**Ngày 4 (13/12):**
- Tổng hợp findings
- Recommendations cho improvements
- Final documentation

---

## 6. Deliverables

### 6.1 Performance Testing

- k6 test scripts cho tất cả scenarios
- Token management scripts (create-tokens.sh, update-all-tokens.sh)
- Test results với metrics chi tiết
- Performance report với recommendations
- Capacity planning cho future scaling

### 6.2 Security Testing

- Manual test script với 15-20 test cases
- npm audit report
- Security findings report với severity classification
- Fix recommendations prioritized
- OWASP compliance assessment

### 6.3 Documentation

- Week 15 progress report
- Test execution logs
- Known issues và workarounds
- Production readiness checklist

---

## 7. Quyết định thiết kế

### 7.1 Pre-created tokens vs Auth trong test

Quyết định: Pre-create tokens.

Lý do: Rate limit register 5/60s không cho phép tạo nhiều users trong test. Pre-create tokens giúp test chạy nhanh, không bị 429, và isolate được mỗi VU với token riêng.

Trade-off: Token expire sau 1 giờ, cần refresh manual. Nhưng đổi lại được stability và repeatability của tests.

### 7.2 Manual vs Automated security testing

Quyết định: Ưu tiên manual testing với curl.

Lý do: Automated tools (ZAP, Burp) tạo nhiều false positives và cần time để configure. Manual testing cho control tốt hơn và focus vào real issues. npm audit cho dependency scan là đủ cho automated part.

Trade-off: Manual testing tốn time hơn nhưng quality cao hơn. Có thể add automated tools sau nếu cần.

### 7.3 Test environment

Quyết định: Local development environment (localhost:8000).

Lý do: Week 15 focus vào functionality testing, chưa có production/staging environment. Local testing đủ để verify code quality và find bugs.

Trade-off: Không test được production network conditions, load balancer, CDN. Nhưng đó là concern cho deployment phase, không phải testing phase.

