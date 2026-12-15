# Kế hoạch Quản lý Vòng đời API (API Lifecycle Plan) · Shopee Review Analyzer

Tài liệu này mô tả chiến lược phiên bản hóa, quy tắc tương thích ngược, kịch bản nâng cấp `v1 → v2`, kế hoạch deprecation/migration và quy trình vận hành – bảo trì sau triển khai cho **Shopee Review Analyzer API**.

---

## 1. Chiến lược Versioning & Quy tắc Tương thích ngược

### 1.1. Chiến lược Versioning
- **URI Path Versioning:** Toàn bộ endpoint nghiệp vụ mang tiền tố phiên bản lớn `/api/v1/...` (cấu hình tại `backend/src/main.ts`), tách biệt với các endpoint hạ tầng (`/livez`, `/readyz`, `/metrics`, `/docs`).
- **Response Version Header:** Mọi phản hồi HTTP đều đính kèm header `X-API-Version-Served: 1` (từ middleware `telemetry` trong `backend/src/platform.ts`) giúp consumer và hệ thống log nhận biết chính xác phiên bản đang phục vụ.
- **Quy ước Semantic Versioning cho mã nguồn phát hành:** `vMAJOR.MINOR.PATCH` (ví dụ `v1.0.0`). Chỉ khi có breaking change trên hợp đồng API mới tăng phiên bản URI (`/api/v2`).

### 1.2. Phân định Non-breaking vs Breaking Changes

| Loại thay đổi | Ví dụ cụ thể | Chính sách áp dụng |
| --- | --- | --- |
| **Non-breaking (Tương thích ngược)** | Thêm trường tùy chọn vào response JSON; thêm endpoint mới (như `POST /api/v1/analyses/{id}/chat`); thêm query param không bắt buộc; nới lỏng giới hạn đầu vào. | Cập nhật trực tiếp trên `/api/v1`, cập nhật `docs/openapi.yaml` và ghi chú trong Release Notes. |
| **Breaking Change (Phá vỡ tương thích)** | Xóa hoặc đổi tên trường trong response; đổi kiểu dữ liệu (ví dụ Unix timestamp → ISO-8601); thêm trường bắt buộc vào request; thay đổi mã HTTP hoặc cấu trúc lỗi; đổi đường dẫn URI. | **Không** sửa đè trực tiếp trên `/api/v1`. Phải phát hành `/api/v2` song song, đánh dấu deprecated cho `/api/v1` và chạy lộ trình migration. |

---

## 2. Kịch bản Thay đổi `v1 → v2`, Deprecation & Migration

### 2.1. Kịch bản thay đổi cụ thể (`GET /api/v1/analyses/{id}` → `GET /api/v2/analyses/{id}`)
- **Vấn đề ở `v1`:** Trong quá trình phát triển từ bản mock lên AI thật, đối tượng `result` của `GET /api/v1/analyses/{id}` chứa nhiều nhóm dữ liệu (thống kê sao, cảm xúc, khía cạnh, rủi ro) lồng nhau và dùng thời gian Unix seconds theo định dạng Shopee.
- **Thiết kế ở `v2` (Breaking Change):**
  1. Tách phẳng và chuẩn hóa schema phản hồi thành các khối cố định: `summary`, `aspects[]`, `risk_flags[]`, kèm trường `model_version` để truy vết phiên bản checkpoint AI.
  2. Chuẩn hóa mọi trường thời gian sang ISO-8601 UTC (`2026-12-14T09:00:00Z`).
  3. Chuẩn hóa lỗi và giữ nguyên định dạng RFC 9457 (`application/problem+json`).
- **Tác động tới Consumer:** Extension (`extension/report.js`) hoặc ứng dụng bên thứ ba đang đọc trường theo cấu trúc `v1` sẽ bị lỗi hiển thị nếu `v1` bị tắt đột ngột.

### 2.2. Cơ chế Deprecation đã cài sẵn trong Backend
Trong `backend/src/platform.ts` đã triển khai sẵn decorator `@Deprecated(sunsetDate, successor)` và `DeprecationInterceptor`:

```ts
// Ví dụ áp dụng trên controller v1 khi ra mắt v2:
@Get(':id')
@Deprecated('2027-03-01T00:00:00Z', '/api/v2/analyses/:id')
async getV1(...) { ... }
```

Khi handler `v1` được gắn `@Deprecated`:
1. **Trước ngày Sunset:** Endpoint vẫn hoạt động bình thường nhưng tự động trả thêm 3 header chuẩn HTTP:
   - `Deprecation: true`
   - `Sunset: Mon, 01 Mar 2027 00:00:00 GMT`
   - `Link: </api/v2/analyses/:id>; rel="successor-version"`
2. **Từ thời điểm Sunset trở đi:** Interceptor tự động từ chối request bằng **`410 Gone`** (chuẩn `application/problem+json`, detail: `"This API version has sunset"`).

### 2.3. Lộ trình Migration 4 giai đoạn (90 ngày) & Thông báo Consumer

| Giai đoạn | Thời gian | Hành động kỹ thuật | Thông báo & hỗ trợ Consumer |
| --- | --- | --- | --- |
| **1. Parallel Release** | Ngày 0 | Triển khai `/api/v2` chạy song song `/api/v1`; cập nhật OpenAPI `v2` và `docs/developer-guide.md`. | Phát hành Release Notes (`v2.0.0`), cập nhật README và gửi thông báo tới nhóm consumer. |
| **2. Deprecation Notice** | Ngày 15 | Gắn `@Deprecated` lên endpoint `v1`, đánh dấu `deprecated: true` trong `docs/openapi.yaml`. | Consumer nhận tự động qua header `Deprecation`, `Sunset`, `Link`; cung cấp bảng ánh xạ trường `v1 → v2`. |
| **3. Traffic Monitoring** | Ngày 15–89 | Theo dõi tỷ lệ traffic còn gọi `v1` qua Prometheus (`http_requests_total{route=~"/api/v1/.*"}`). | Nhắc nhở các consumer chưa nâng cấp Extension/client trước mốc sunset 14 ngày. |
| **4. Sunset & Cleanup** | Ngày 90+ | `DeprecationInterceptor` tự trả `410 Gone` cho `v1`; sau khi traffic về 0, gỡ bỏ mã nguồn `v1`. | Ghi nhận hoàn tất migration trong Changelog. |

---

## 3. Quy trình Release, Vận hành, Giám sát & Bảo trì

### 3.1. Quy trình Release
1. **Phát triển theo nhánh:** Không push trực tiếp vào `main` (được bảo vệ bởi GitHub Ruleset); mọi thay đổi tạo nhánh riêng (`feat/*`, `fix/*`, `docs/*`).
2. **Kiểm tra tự động (CI):** Mở Pull Request kích hoạt `.github/workflows/ci.yml` chạy tuần tự: TypeScript lint (`backend` & `extension`) → DB migration → Vitest/Supertest E2E trên PostgreSQL 17 & Redis 7 → build Extension.
3. **Review & Merge:** Ít nhất 1 thành viên review theo `.github/CODEOWNERS` trước khi merge vào `main`.
4. **Đóng gói & Gắn Tag:** Chạy k6 smoke/load test và security checks, gắn tag release (ví dụ `git tag -a v1.0.0 -m "Release v1.0.0"`) và xuất bản Release Notes kèm hash model trong `ai-service/models.lock.json`.

### 3.2. Giám sát & Vận hành (Monitoring)
- **Health Probes:** `GET /livez` (kiểm tra tiến trình sống), `GET /readyz` (kiểm tra kết nối PostgreSQL `SELECT 1` và Redis `PING`), và `GET http://ai-service:9000/health` (kiểm tra trạng thái nạp 5 model AI + kết nối Ollama).
- **RED Metrics:** `backend` xuất `http_requests_total` và `http_request_duration_seconds` tại `/metrics`; Prometheus (`:9090`) scrape định kỳ và Grafana (`:3000`) trực quan hóa.
- **Cảnh báo:** Quy tắc trong `observability/alerts.yml` kích hoạt cảnh báo khi độ trễ **p95 > 1 giây liên tục trong 5 phút**.
- **Structured Logging:** Mọi request in log JSON 1 dòng kèm `request_id` (nhận từ `X-Request-Id` hoặc tự sinh UUID) để truy vết xuyên suốt giữa client và server.

### 3.3. Xử lý Sự cố (Incident Runbook)

| Sự cố | Dấu hiệu phát hiện | Cách khắc phục nhanh |
| --- | --- | --- |
| **PostgreSQL hoặc Redis gián đoạn** | `/readyz` trả `503 Service Unavailable`; lỗi kết nối trong log `backend`. | Kiểm tra `docker compose ps` và `docker compose logs postgres redis`; khởi động lại dịch vụ phụ thuộc (Redis bật AOF giúp giữ lại hàng đợi). |
| **AI Service quá tải CPU / Job timeout** | `worker` log `fetch failed`; CPU `ai-service` tăng cao kéo dài; job nằm lâu ở `running`. | Kiểm tra số review của sản phẩm và log `worker`/`ai-service`; xả job tồn đọng nếu cần và chạy `docker compose restart ai-service worker`. |
| **Ollama trên máy host tắt hoặc chậm** | `ai-service` không kết nối được `CHAT_OLLAMA_URL/api/version`. | API `/analyses/{id}/chat` tự fallback trả thống kê và trích đoạn dẫn chứng (không gián đoạn dịch vụ); bật lại Ollama với `OLLAMA_HOST=0.0.0.0:11434`. |
| **Lỗi CORS từ Chrome Extension** | Trình duyệt báo chặn `Origin: chrome-extension://...`. | Đối chiếu `EXTENSION_ID` trong `.env` với ID trên `chrome://extensions`, chạy `docker compose up -d backend worker` và Reload extension. |

### 3.4. Bảo trì sau triển khai
- **Bảo mật phụ thuộc:** Chạy `npm audit` định kỳ trước mỗi bản phát hành và cập nhật bản vá bảo mật (như đã nâng `drizzle-orm` từ `0.44.7` lên `0.45.4` đưa số cảnh báo production về `0`).
- **Dọn dẹp dữ liệu:** Thiết lập tác vụ định kỳ xóa bản ghi hết hạn (`expires_at < NOW()`) trong bảng `idempotency_keys` để giữ dung lượng database ổn định.
- **Quản lý phiên bản mô hình AI:** Mọi checkpoint mới phát hành qua Hugging Face đều cập nhật SHA-256 trong `models.lock.json` và giữ bản sao lưu tự động ở `ai-service/models/.previous/` để rollback nhanh khi chất lượng suy giảm.
