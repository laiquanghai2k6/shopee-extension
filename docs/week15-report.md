# Báo cáo tổng kết Tuần 15 — Bảo đảm chất lượng và Bảo vệ dự án

**Dự án:** Shopee Review Analyzer (Hệ thống phân tích đánh giá sản phẩm theo kiến trúc SOA)  
**Ngày cập nhật:** 15/12/2026  
**Nhánh làm việc:** `week15-testing`  
**Repository:** https://github.com/laiquanghai2k6/shopee-extension  
**Phạm vi:** Kiểm thử tự động & độ phủ mã nguồn, Đánh giá hiệu năng (k6), Rà soát bảo mật (OWASP), Quản lý vòng đời API, API as a Product và Tổng kết dự án.

---

## 1. Mục tiêu và tổng quan kết quả Tuần 15

Tuần 15 tập trung chứng minh chất lượng API trên bốn khía cạnh: kiểm thử tự động (kèm độ phủ dòng lệnh và nhánh), đánh giá hiệu năng dưới tải, rà soát bảo mật và khả năng vận hành/duy trì API như một sản phẩm lâu dài.

| Hạng mục | Kết quả đạt được | Tài liệu / Bằng chứng |
| :--- | :--- | :--- |
| **Kiểm thử tự động & Độ phủ** | 95 test cases tự động + 8 kịch bản k6; Backend đạt **96.80% Lines / 82.02% Branch / 100% Funcs**, AI Service đạt **79% Line + Branch**, Extension **4 unit tests** | `backend/test/`, `ai-service/test_*.py`, `tests/run-coverage.ps1` |
| **Đánh giá hiệu năng (k6)** | Load test 5 VU (2.5 phút): **100% đạt** (1,812/1,812 checks), `p50 = 11ms`, `p95 = 22ms`, `12.05 req/s`, `0%` lỗi | `tests/performance/`, `tests/performance/results/` |
| **Rà soát bảo mật (OWASP)** | 16/17 ca thủ công đạt, 9/9 ca HTTP trên Docker local đạt; vá `drizzle-orm` lên `0.45.4` giảm lỗ hổng production về **0** | `tests/security/SECURITY-REPORT.md`, `tests/security/npm-audit.txt` |
| **Quản lý vòng đời API** | Chiến lược URI versioning `/api/v1`, kịch bản chuyển đổi `v1 -> v2` bằng `Deprecation`/`Sunset`/`410 Gone`, quy trình release & incident runbook | `docs/api-lifecycle.md`, `backend/src/platform.ts` |
| **API as a Product & DX** | Tài liệu cho developer tích hợp nhanh trong 5 phút, ví dụ luồng Node.js, SLO/KPI và mô hình cung cấp dịch vụ | `docs/developer-guide.md`, `docs/openapi.yaml` |

---

## 2. Kiểm thử tự động và độ phủ mã nguồn (Automated Testing & Coverage)

### 2.1 Kiến trúc bộ test 3 tầng

Hệ thống được tổ chức kiểm thử theo mô hình 3 tầng từ cô lập đến toàn hệ thống:

| Tầng kiểm thử | Dịch vụ / Công cụ | Số lượng | Phạm vi kiểm thử chính |
| :--- | :--- | :---: | :--- |
| **Tầng 1: Unit Test** | Backend (Vitest) | 17 | Chuẩn hóa dữ liệu (`core.test.ts`), guard chat (`analysis-chat.spec.ts`), telemetry, `ProblemFilter` RFC 7807, `DeprecationInterceptor` + `410 Gone`, rate limit `429`, `parse()` Zod, `JwtGuard`, `ArchiveController` (`unit.platform.test.ts`), `SystemController` `/livez`/`/readyz`/`/metrics` và BullMQ `worker.ts` (`unit.worker-app.test.ts`). |
| | Extension (Vitest) | 4 | Logic chuẩn hóa dữ liệu Shopee `validRatingId`, `normalize` (khử trùng lặp, lọc sao, biến thể, media) và `sendExtensionMessage` xử lý mất kết nối (`unit.extension.test.ts`). |
| | AI Service (`unittest`) | 36 | Trích xuất khía cạnh (`test_aspects.py`), chấm điểm rủi ro (`test_review_risk.py`), chi tiết báo cáo (`test_report_details.py`), lọc liên quan (`test_review_relevance.py`), hỏi đáp RAG (`test_review_chat.py`). |
| **Tầng 2: Integration Test** | Backend (Vitest) | 11 | Luồng `AuthController` (register/login/Google OAuth/409), `ReviewsService` & `ReviewsController` (ingest, idempotency replay/409, cursor pagination, ETag `304`, đẩy job BullMQ `202`), `AnalysesController` (`analysis-chat.test.ts`, `integration.api-flows.test.ts`). |
| | AI Service (`unittest`) | 4 | Kiểm thử endpoint `GET /health`, `POST /analyse`, `POST /chat`, xác thực Bearer `401`, giới hạn payload `413`, validate JSON `400`, các nhánh cảm xúc và fallback model phụ (`test_server.py`). |
| **Tầng 3: System / E2E** | Backend (Supertest + Docker) | 6 | Chạy xuyên suốt NestJS + PostgreSQL + Redis thật (`api.e2e.test.ts`): đăng ký, ingest, idempotency, phân trang, ETag 304, lưu trữ. |
| | Phi chức năng (k6 + OWASP) | 17 ca + 8 kịch bản | Hiệu năng tải (`tests/performance/`) và kiểm thử bảo mật (`tests/security/manual-tests.sh`). |

### 2.2 Kết quả đo độ phủ dòng lệnh và nhánh (Line & Branch Coverage)

Đo bằng kịch bản `tests/run-coverage.ps1` (Vitest + V8 cho Backend, Python `coverage --branch` cho AI Service):

- **Backend & Extension (32/32 Unit + Integration PASS):**
  - Tổng độ phủ Backend: **96.80% Lines/Statements**, **82.02% Branch**, **100% Functions**.
  - Chi tiết module nghiệp vụ: `app.ts` (100% / 100%), `worker.ts` (100% / 89.47%), `platform.ts` (100% / 95.65%), `archive.ts` (100% / 83.33%), `reviews.ts` (98.82% / 90.27%), `auth.ts` (97.82% / 86.95%), `analyses.ts` (98.36% / 58.62%), `analysis-chat.ts` (94.23% / 78.09%), `analysis-summary.ts` (89.13% / 75.86%), `schema.ts` (100% / 100%).
  - Extension logic thuần (`normalize.ts`, `runtime.ts`): **4/4 unit tests PASS**.
- **AI Service (40/40 Unit + Integration PASS trong 0.41s):**
  - Tổng độ phủ: **79% Line + Branch** (tăng từ 49% ban đầu).
  - Chi tiết module: `aspects.py` (100%), `review_risk.py` (100%), `report_details.py` (100%), `review_relevance.py` (100%), `signals.py` (98%), `review_statistics.py` (93%), `server.py` (85%), `product_chat.py` (83%), `review_chat.py` (73%).

### 2.3 Phân tích phần chưa được kiểm thử

1. **Khởi tạo tiến trình (`backend/src/main.ts`, `migrate.ts`, `seed.ts`):** Là các file entrypoint khởi động server và chạy SQL migration/seed; đã được kiểm chứng gián tiếp qua Docker Compose và E2E test thay vì unit test.
2. **Wrapper nạp trọng số PyTorch/HuggingFace (`ai-service/aspect_transformer.py`, `relevance_model.py`):** Phụ thuộc trực tiếp file checkpoint `.safetensors` (~2.6 GB) và runtime `torch`; được kiểm chứng trong môi trường Docker chạy thật.
3. **Giao diện DOM Chrome Extension (`extension/src/popup.ts`, `content.ts`, `collector/`):** Phần logic thuần (`normalize.ts`, `runtime.ts`) đã có unit test; phần thao tác DOM trang Shopee và giao diện popup được kiểm thử thủ công trên Chrome kết hợp `tsc --noEmit` (do trang Shopee có cơ chế chống bot/CAPTCHA nên chưa chạy browser automation).

---

## 3. Đánh giá hiệu năng (Performance Testing với k6)

### 3.1 Điều kiện thực nghiệm và kịch bản

- **Môi trường:** Docker Compose local (NestJS Backend, PostgreSQL 16, Redis 7, Worker), công cụ **k6**.
- **Workload:** Luồng API chuẩn gồm gửi đánh giá (`POST /api/v1/reviews/ingest`), truy vấn danh sách có phân trang (`GET /api/v1/products/:itemId/reviews`), kích hoạt phân tích và kiểm tra trạng thái.

| Kịch bản | Trạng thái | Thời lượng | Số VU | Kết quả |
| :--- | :--- | :---: | :---: | :--- |
| **Smoke Test** | Đã chạy | 3 giây | 1 | 100% đạt (5/5 checks) |
| **Load Test** | Đã chạy | 2.5 phút | 5 | 100% đạt (1,812/1,812 checks) |
| **Stress Test** | Sẵn sàng | 2.5–5 phút | 5 | Kịch bản đã nạp token sẵn |
| **Spike Test** | Sẵn sàng | 4 phút | 5 | Kịch bản đã nạp token sẵn |
| **Soak Test** | Sẵn sàng | 10–60 phút | 5 | Kịch bản đã nạp token sẵn |
| **Scalability Test** | Sẵn sàng | 9 phút | 5 | Kịch bản đã nạp token sẵn |

### 3.2 Chỉ số hiệu năng đo được (Load Test — 5 VU, 2.5 phút)

| Chỉ số | Giá trị đo được | Đánh giá so với mục tiêu |
| :--- | :---: | :--- |
| **Tỷ lệ thành công** | 100% (1,812 / 1,812 checks) | Đạt (mục tiêu >= 99%) |
| **Error rate** | 0.00% | Đạt (mục tiêu < 1%) |
| **Throughput** | 12.05 req/s | Ổn định trên 1 replica local |
| **Latency trung bình / p50** | 12 ms / 11 ms | Rất nhanh |
| **Latency p90 / p95** | 17 ms / 22 ms | Vượt xa mục tiêu p95 < 200 ms |
| **Latency tối đa (Max)** | 91 ms | Không có spike bất thường |

### 3.3 Vấn đề hiệu năng phát hiện và giải pháp cải tiến

- **Vấn đề gặp phải:** Khi để mỗi VU tự gọi `POST /api/v1/auth/register` hoặc `login` ngay trong vòng lặp tải, bộ giới hạn tần suất (`5 req/60s` cho auth) lập tức trả về `429 Too Many Requests`, làm sai lệch chỉ số độ trễ của các endpoint nghiệp vụ chính. Ngoài ra, dữ liệu test cố định gây xung đột khóa trùng và có 20 lỗi nhỏ về format payload/Idempotency-Key qua 3 vòng chạy thử.
- **Giải pháp áp dụng:** Xây dựng cơ chế **Pre-created Token System** (`create-tokens.sh` + `update-all-tokens.sh`) tạo trước 5 tài khoản và 5 JWT token riêng biệt (mỗi VU dùng 1 token độc lập trong 1 giờ), tách hoàn toàn bước xác thực khỏi vòng lặp đo tải. Kết quả loại bỏ 100% lỗi `429` nhiễu và khắc phục toàn bộ 20 lỗi kịch bản.
- **Hoạch định năng lực (Capacity Planning):**
  - 5–20 người dùng đồng thời: cấu hình 1 replica hiện tại đáp ứng tốt (~48 req/s, p95 ~30 ms).
  - 20–50 người dùng: bổ sung 2 backend replicas sau reverse proxy.
  - 50–100 người dùng: 5 replicas + load balancer + PostgreSQL read replica.

---

## 4. Rà soát bảo mật (Security Review)

### 4.1 Đánh giá các lớp bảo vệ chính

- **Authentication:** Mật khẩu băm bằng `bcryptjs`, xác thực stateless bằng JWT (`jsonwebtoken`) có thời hạn 1 giờ; hỗ trợ Google OAuth kiểm tra `aud` khớp `GOOGLE_CLIENT_ID`; giao tiếp nội bộ Backend -> AI Service bảo vệ bằng Bearer `AI_SERVICE_TOKEN` so sánh thời gian hằng (`hmac.compare_digest`).
- **Authorization:** Mọi tài nguyên phân tích và lưu trữ đều ràng buộc theo `userId` lấy từ JWT; truy cập tài nguyên của người dùng khác bị chặn bằng `403 Forbidden` (chống IDOR).
- **Input Validation & Chống Injection:** Kiểm tra lược đồ chặt chẽ bằng Zod (`400`/`422`), truy vấn CSDL qua Drizzle ORM tham số hóa (prepared statements), giới hạn kích thước payload AI Service (`413`).
- **Rate Limiting, Headers & Logging:** Giới hạn tần suất theo IP/user bằng Redis trả `429 Too Many Requests` kèm `Retry-After`; kích hoạt `helmet` và CORS chỉ cho phép `chrome-extension://<EXTENSION_ID>`; ghi log có cấu trúc kèm `X-Request-Id`, mã HTTP và thời gian xử lý.

### 4.2 Kết quả kiểm chứng và bản vá thực tế

| Phạm vi kiểm chứng | Kết quả |
| :--- | :--- |
| Bộ test bảo mật thủ công (`tests/security/manual-tests.sh`) | **16/17 ca đạt (94%)**. Duy nhất 1 ca kỳ vọng header `X-RateLimit-*` chưa xuất hiện (hiện trả `429` + `Retry-After`). |
| Kiểm thử HTTP trên Docker local | **9/9 ca đạt**: thiếu token (`401`), truy cập chéo người dùng (`403`), dữ liệu sai định dạng (`422`), idempotency (`409` khi đổi payload), CORS, và khóa rate limit đăng nhập ở lượt thứ 6 (`429`). |
| Audit phụ thuộc (`npm audit`) sau bản vá | Nâng `drizzle-orm` từ `0.44.7` lên `0.45.4`: lỗ hổng **production giảm từ 1 High xuống 0**. Còn 7 cảnh báo ở nhóm `devDependencies` (không đóng gói vào runtime). |

### 4.3 Rủi ro còn lại và khuyến nghị

1. **Biên giới triển khai route collector:** Route thu thập dữ liệu nội bộ hiện chỉ phục vụ Docker local; trước khi public lên internet cần bổ sung cơ chế xác thực riêng hoặc tắt route này qua biến môi trường.
2. **Quét bảo mật tự động bổ sung:** Chưa chạy quét động OWASP ZAP và quét container image Trivy; khuyến nghị tích hợp vào pipeline CI trước khi triển khai production thực tế.
3. **Header thông tin rate limit:** Có thể bổ sung `X-RateLimit-Limit` và `X-RateLimit-Remaining` để cải thiện trải nghiệm cho client tích hợp.

---

## 5. Quản lý vòng đời API (API Lifecycle)

Chi tiết đầy đủ được trình bày tại [docs/api-lifecycle.md](file:///c:/Users/Carbon/Documents/GitHub/shopee-extension/docs/api-lifecycle.md). Các nguyên tắc cốt lõi gồm:

1. **Chiến lược phiên bản (URI Versioning):** Toàn bộ endpoint nghiệp vụ sử dụng tiền tố `/api/v1/...`, kèm header phản hồi `X-API-Version-Served: 1` để giám sát lưu lượng từng phiên bản.
2. **Tương thích ngược (Backward Compatibility):**
   - *Non-breaking changes* (thêm trường optional trong response, thêm query param không bắt buộc, thêm endpoint mới) được phát hành trực tiếp trên `v1` (tăng MINOR/PATCH).
   - *Breaking changes* (xóa/đổi tên trường, đổi kiểu dữ liệu, đổi mã lỗi/semantics) bắt buộc mở nhánh `/api/v2/...` và giữ song song `v1` tối thiểu 90 ngày.
3. **Kịch bản chuyển đổi `v1 -> v2` & Deprecation:**
   - Ví dụ nâng cấp `POST /api/v1/reviews/ingest` sang `v2` (chuyển khóa định danh sang `source_review_id` và bắt buộc `product_title`).
   - Hệ thống đã cài đặt sẵn decorator `@Deprecated(sunsetDate, successor)` và `DeprecationInterceptor` trong `backend/src/platform.ts`: trước ngày `sunset`, API tự động gắn header `Deprecation: true`, `Sunset`, `Link: <...>; rel="successor-version"`; sau ngày `sunset`, tự động từ chối bằng mã **`410 Gone`** chuẩn RFC 7807 (đã kiểm chứng bằng unit test).
   - Thông báo consumer qua 3 kênh: HTTP headers, CHANGELOG/GitHub Releases và tài liệu Developer Guide.
4. **Quy trình Release, Monitoring & Incident Runbook:**
   - Phát hành qua Pull Request (bắt buộc qua CI `lint`, `test`, `e2e`) và gắn SemVer tag (`v1.0.0`).
   - Giám sát liên tục qua `/livez`, `/readyz`, `/metrics` (Prometheus) và dashboard Grafana (theo dõi `http_requests_total`, độ trễ p95, tỷ lệ lỗi 5xx).
   - Quy trình xử lý sự cố 4 bước: Phát hiện (Alert) -> Khoanh vùng bằng `X-Request-Id` -> Giảm nhẹ/Rollback Docker image -> Viết Post-mortem và bổ sung regression test.

---

## 6. API as a Product và Developer Experience

Chi tiết hướng dẫn dành cho bên tích hợp được biên soạn tại [docs/developer-guide.md](file:///c:/Users/Carbon/Documents/GitHub/shopee-extension/docs/developer-guide.md) kết hợp đặc tả [docs/openapi.yaml](file:///c:/Users/Carbon/Documents/GitHub/shopee-extension/docs/openapi.yaml):

- **Giá trị cho Consumer:** Biến dữ liệu đánh giá Shopee thô thành báo cáo cảm xúc, phân tích 5 khía cạnh (`price`, `quality`, `delivery`, `packaging`, `shop`), cảnh báo rủi ro spam và trợ lý hỏi đáp RAG có trích dẫn bằng chứng cụ thể.
- **Trường hợp sử dụng:** Tiện ích trình duyệt (Chrome Extension) cho người mua, bảng theo dõi chất lượng sản phẩm cho nhà bán hàng, và dịch vụ phân tích hậu mãi tích hợp vào hệ thống nội bộ.
- **Chỉ số thành công (SLO/KPI):** Uptime >= 99.5%, độ trễ p95 API CRUD < 200 ms (thực tế đo được 22 ms), tỷ lệ lỗi 5xx < 0.5%, thời gian tích hợp lần đầu (TTFC) <= 5 phút.
- **Trải nghiệm lập trình viên (DX):** Cung cấp Quickstart 5 phút (đăng ký -> lấy JWT -> ingest có `Idempotency-Key` -> tạo phân tích -> polling/hỏi đáp), ví dụ mẫu chạy ngay bằng Node.js/curl và Swagger UI tại `/docs`.
- **Mô hình cung cấp dịch vụ (định hướng Public API):** Đề xuất 3 gói `Free` (120 req/phút, giới hạn phân tích/ngày), `Pro` (tăng quota + webhook thông báo hoàn tất job) và `Enterprise` (triển khai riêng, SLA 99.9%).

---

## 7. Tổng kết dự án, hạn chế và bài học rút ra

### 7.1 So sánh mục tiêu ban đầu (MVP) với kết quả cuối cùng

| Tiêu chí | Phạm vi ban đầu (MVP — Tuần 12) | Kết quả hoàn thiện (Tuần 15) |
| :--- | :--- | :--- |
| **Kiến trúc dịch vụ** | Backend API + Extension cơ bản | Kiến trúc SOA 7 container: Backend (NestJS), Worker (BullMQ), AI Service (FastAPI + PyTorch + Ollama), PostgreSQL, Redis, Prometheus, Grafana. |
| **Chức năng phân tích AI** | Phân loại cảm xúc cơ bản | Đầy đủ cảm xúc 3 lớp, 5 khía cạnh (Transformer/Baseline), chấm điểm rủi ro spam, lọc review rác và hỏi đáp RAG theo bằng chứng. |
| **Chuẩn hóa API** | REST cơ bản | OpenAPI 3.0, RFC 7807 `problem+json`, `Idempotency-Key`, Cursor Pagination, `ETag`/`304`, `@Deprecated`/`410 Gone`, `X-Request-Id`. |
| **Chất lượng & Kiểm thử** | Chưa có test tự động | 95 test cases (Backend 96.80% Lines / 82.02% Branch / 100% Funcs; AI Service 79%; Extension 4 unit tests), 8 kịch bản k6 (`p95 = 22ms`), 17 ca bảo mật OWASP, 0 lỗ hổng production. |

### 7.2 Các cột mốc Git chính

- **Tuần 12 (`v0.1`):** Thiết kế hợp đồng `docs/openapi.yaml`, dựng khung NestJS + PostgreSQL + Redis, kiểm thử mã trạng thái HTTP.
- **Tuần 13–14 (`v0.5`):** Tích hợp `ai-service` (huấn luyện & nạp mô hình từ Hugging Face, kết nối Ollama Qwen), tách 2 extension (`extension` và `collector`), bổ sung Prometheus/Grafana, hoàn thiện luồng phân tích & chat thực tế.
- **Tuần 15 (`v1.0.0`):** Hoàn thiện bộ kiểm thử hiệu năng k6, kiểm thử bảo mật OWASP + vá `drizzle-orm`, tài liệu API Lifecycle & Developer Guide, mở rộng Unit/Integration test nâng độ phủ mã nguồn cả Backend và AI Service.

### 7.3 Hạn chế còn lại và bài học rút ra

**Hạn chế còn lại:**
- Các mô hình AI cục bộ (Transformer + E5 + Ollama) đòi hỏi RAM/CPU lớn khi chạy trên máy cá nhân không có GPU rời, nên thời gian xử lý job phân tích lớn còn chậm.
- Chưa thiết lập môi trường staging/production công khai với HTTPS và quét ZAP/Trivy tự động trên CI.
- Chưa có E2E automation cho giao diện Chrome Extension.

**Bài học rút ra:**
1. **Thiết kế hợp đồng API trước (Contract-first):** Việc giữ `docs/openapi.yaml` đồng bộ ngay từ đầu giúp backend, extension và kịch bản k6 hạn chế sai lệch cấu trúc request/response.
2. **Tách biệt hạ tầng trong kiểm thử:** Tách rõ Unit/Integration test (dùng mock, chạy < 2 giây, đo coverage cao) khỏi System/Load test (chạy trên Docker thật, tách bước tạo token khỏi vòng lặp tải) giúp phát hiện lỗi nhanh và đo hiệu năng chính xác.
3. **Bảo mật và vòng đời cần thiết kế từ kiến trúc:** Chuẩn hóa RFC 7807, `X-Request-Id`, rate limit và cơ chế `@Deprecated`/`Sunset` ngay ở lớp `platform` giúp toàn bộ endpoint tuân thủ đồng nhất mà không phải lặp lại code.
