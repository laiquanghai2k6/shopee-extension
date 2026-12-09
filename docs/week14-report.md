# TUẦN 14 | BÁO CÁO HOÀN THIỆN CHỨC NĂNG

**Shopee Review Analyzer – Technical Evaluation (Giai đoạn 1)**

**MỤC TIÊU:** Hoàn thiện các chức năng MVP đã chốt, đối chiếu lại API contract với mã nguồn thực tế, chạy kiểm thử tự động và tổng hợp bằng chứng thực thi cho buổi đánh giá giai đoạn 1.

**THÔNG TIN CHUNG:** Repository https://github.com/laiquanghai2k6/shopee-extension (nhánh `feat/AI-service`) · OpenAPI: `docs/openapi.yaml` · Postman: `docs/postman/Shopee-Review-Analyzer.postman_collection.json` · Ngày nộp: 08/12/2026.

## A. Nội dung nhóm đã hoàn thiện

### 1. Hoàn thiện chức năng và API design

- **Các nhóm endpoint MVP đã chạy ổn định:**
  - Xác thực: `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/google` (cấp JWT HS256 có hạn 1 giờ, mật khẩu băm bằng `bcryptjs`).
  - Thu thập và truy vấn đánh giá: `POST /api/v1/reviews/ingest` (nhận theo lô 1–50 review cùng sản phẩm, upsert theo `rating_id`), `GET /api/v1/products/{itemId}/reviews` (lọc `rating_star`, `has_media`, sắp xếp `newest`/`oldest`, chọn trường `fields`), và `POST /api/v1/reviews/archive` phục vụ extension gom dữ liệu huấn luyện.
  - Phân tích AI và hỏi đáp: `POST /api/v1/products/{itemId}/analyses`, `GET /api/v1/analyses/{id}` (chỉ chủ sở hữu mới xem được), và `POST /api/v1/analyses/{id}/chat` cho phép đặt câu hỏi trực tiếp trên tập review của lượt phân tích đó.
- **Quy ước đặt tên và HTTP semantics:** Đường dẫn dùng danh từ số nhiều, gắn tiền tố `/api/v1` và header `X-API-Version-Served: 1`. Các mã phản hồi nhất quán theo ngữ nghĩa: `201` khi tạo tài khoản, `202` khi tiếp nhận ingest hoặc xếp hàng job, `200`/`304` cho truy vấn có `ETag`, `400`/`422` khi đầu vào không hợp lệ, `401`/`403` cho xác thực và phân quyền, `404` khi không có bản ghi, `409` khi xung đột dữ liệu, `429` khi vượt giới hạn tần suất.
- **API design patterns đã áp dụng:**
  - **Async Request-Reply:** `POST /products/{itemId}/analyses` tạo bản ghi `queued`, đưa job vào BullMQ (Redis) rồi trả ngay `202 Accepted` kèm header `Location: /api/v1/analyses/{id}`. Worker chạy tách biệt (`concurrency=3`, retry 3 lần) để tránh timeout HTTP khi chạy mô hình AI trên vài trăm review.
  - **Idempotency-Key:** Các endpoint ghi nhận header `Idempotency-Key` (lưu trong `idempotency_keys` 24 giờ, khóa bằng `pg_advisory_xact_lock` và kiểm tra hash SHA-256 của payload). Nếu extension gửi lại do rớt mạng sẽ trả về kết quả cũ; nếu dùng lại key cũ với payload khác sẽ báo `409 Conflict`.
  - **Keyset Cursor Pagination & Conditional GET:** Truy vấn review dùng con trỏ `base64url({ t, id, sort })` kết hợp index `(product_id, ctime, id)` thay vì `OFFSET` để không bị nhảy hoặc trùng dòng khi có dữ liệu mới ingest vào; kết hợp `ETag` / `If-None-Match` trả `304 Not Modified` khi dữ liệu chưa đổi.

### 2. Chất lượng code và kiến trúc

- **Tổ chức module và tách trách nhiệm:**
  - `backend/src/`: Tách rõ controller theo tài nguyên (`auth.ts`, `reviews.ts`, `analyses.ts`, `archive.ts`), xử lý đầu vào/tóm tắt (`analysis-input.ts`, `analysis-summary.ts`), tầng database (`db.ts`, `schema.ts`, `migrate.ts`, `seed.ts`), tầng hạ tầng dùng chung (`platform.ts`) và tiến trình nền (`worker.ts`).
  - `ai-service/`: Dịch vụ Python FastAPI chạy độc lập, chia rõ phần phân tích khía cạnh (`aspects.py`, `aspect_transformer.py`), lọc độ liên quan (`review_relevance.py`), xếp hạng review đáng ngờ (`review_risk.py`), thống kê báo cáo (`review_statistics.py`, `report_details.py`) và hỏi đáp (`review_chat.py`).
  - `extension/` và `collector/`: Tách thành 2 extension riêng (một bản cho người dùng cuối cần đăng nhập, một bản gom dữ liệu train vào `received/`), dùng chung lõi XHR nhưng tách kênh thông điệp để cài song song không bị đụng nhau.
- **Chuẩn hóa lỗi và logging:** Toàn bộ lỗi đi qua `ProblemFilter` trả định dạng RFC 9457 (`application/problem+json`) gồm `type`, `title`, `status`, `detail`, `instance`, `request_id`. Mỗi request đều ghi log JSON một dòng kèm `request_id`, `method`, `route`, `status`, `duration_ms` và đẩy RED metrics sang `/metrics`.
- **Thay đổi so với thiết kế ban đầu và trade-offs:**
  - Chuyển từ `MockAiClient` (trả `fake_score=0`) sang `ai-service` chạy mô hình thật (Sentiment `xlm-roberta-base`, Aspect Transformer 5 khía cạnh, Relevance và Review Risk). Do trọng số model nặng (~2,6 GB) nên tách khỏi Git, phân phối qua Hugging Face và script `ai-service/setup.ps1` kiểm tra SHA-256.
  - Gắn cố định snapshot review cho mỗi lượt phân tích và bổ sung `POST /api/v1/analyses/{id}/chat`. Trade-off là tăng dung lượng lưu trữ JSONB trong bảng `analyses`, đổi lại kết quả phân tích và hỏi đáp không bị lệch khi sản phẩm có thêm review mới.

### 3. Tài liệu và kiểm thử

- **OpenAPI và Postman:** Đã cập nhật `docs/openapi.yaml` khớp với mã nguồn hiện tại (bao gồm schema báo cáo mới và `/analyses/{id}/chat`), hiển thị trực tiếp tại `/docs` và kèm bộ Postman Collection tại `docs/postman/Shopee-Review-Analyzer.postman_collection.json`.
- **Tổng hợp kết quả kiểm thử:**

| Bộ kiểm thử | Phạm vi kiểm tra | Số lượng | Kết quả |
| --- | --- | --- | --- |
| Backend TypeScript Lint (`tsc --noEmit`) | Kiểm tra kiểu toàn bộ `backend/src/` và `backend/test/` | 1 suite | Pass (0 lỗi) |
| Extension TypeScript Lint (`tsc --noEmit`) | Kiểm tra kiểu Chrome Extension MV3 (`extension/src/`) | 1 suite | Pass (0 lỗi) |
| Backend Unit & Chat Tests (Vitest) | `core.test.ts`, `analysis-chat.test.ts`: contract `HttpAiClient`, ẩn corpus/listing khi poll, chặn `403`, cô lập snapshot | 6 tests | 6 / 6 Pass |
| AI Service Unit Tests (Python `unittest`) | `test_report_details.py`, `test_review_chat.py`, `test_review_relevance.py`: gom trùng, lọc quảng cáo, lexical fallback, abstain khi thiếu bằng chứng, kiểm soát trích dẫn | 25 tests | 25 / 25 Pass (0.020s) |
| Backend E2E Tests (Vitest + Supertest) | `api.e2e.test.ts` (chạy trên CI với PostgreSQL 17 & Redis 7): auth, ingest, cursor, `401`/`403`/`422`/`429`, Google OAuth | 6 tests | 6 tests (CI) |
| Kiểm thử HTTP thực tế (`curl.exe`) | Chạy trực tiếp trên Docker Compose: `202`, `200`, `400`, `401`, `403`, `404`, `409`, `422`, `429` | 9 cases | 9 / 9 Pass |

- **Các lỗi đã phát hiện và xử lý trong giai đoạn này:**
  - Sửa lỗi workflow GitHub Actions CI (`PR #1`, commit `6d96558`) để chạy ổn định lint, migration và E2E test.
  - Lọc các review quảng cáo/lạc đề khỏi snapshot trước khi truy xuất chat để tránh trả lời sai ngữ cảnh.
  - Chặn chatbot trích dẫn mã review hoặc con số nằm ngoài dữ liệu đã truy xuất, đồng thời bổ sung chế độ fallback trả thống kê và trích đoạn khi Ollama không phản hồi.
  - Ẩn raw corpus và thông tin listing khỏi response của `GET /api/v1/analyses/{id}` để tránh phình payload khi client poll liên tục.

### 4. Môi trường chạy thử

- **Đóng gói tái hiện được:** Chạy trọn hệ thống qua `docker-compose.yml` (7 container: `postgres`, `redis`, `ai-service`, `backend`, `worker`, `prometheus`, `grafana`). Script `ai-service/setup.ps1` tự tải model từ Hugging Face, kiểm tra SHA-256 và nạp GGUF vào Ollama.
- **README hoàn chỉnh:** File `README.md` ở thư mục gốc đã ghi rõ yêu cầu môi trường, cấu hình `.env`, build extension, cài model, kiểm tra healthcheck (`/readyz`, `/health`), lệnh chạy test tự động và bảng xử lý lỗi thường gặp.
- **Phương án demo dự phòng:** Trường hợp mất mạng hoặc Shopee chặn XHR, nhóm chạy demo bằng dữ liệu mẫu đã seed (`docker compose exec backend node dist/seed.js`) kết hợp Postman/Swagger UI trên Docker local. Nếu Ollama trên máy host chưa bật, API chat tự chuyển sang chế độ fallback trả thống kê và trích đoạn review có dẫn chứng.

## B. Sản phẩm nộp tuần 14

| Sản phẩm | Chi tiết và đường dẫn kiểm chứng |
| --- | --- |
| MVP hoàn chỉnh | Đã chạy đủ luồng Auth, Ingest, Query, AI Analysis và Review Chat trên nhánh `feat/AI-service` |
| Codebase | `backend/`, `ai-service/`, `extension/`, `collector/`, `observability/`, `docker-compose.yml` |
| OpenAPI và README | `docs/openapi.yaml`, Swagger UI (`/docs`), `README.md`, `ai-service/README.md` |
| Kiểm thử | `backend/test/` (12 tests), `ai-service/test_*.py` (25 tests), `docs/postman/`, ảnh bằng chứng tại `docs/evidence/` |
| Môi trường demo | Docker Compose local, script seed dữ liệu `backend/src/seed.ts`, bộ cài model `ai-service/setup.ps1` |

## C. Kịch bản Demo

1. Kiểm tra trạng thái hệ thống qua `GET /readyz` và mở Swagger UI tại `http://localhost:8000/docs`.
2. Demo luồng nghiệp vụ đầy đủ: đăng ký/đăng nhập lấy JWT → đẩy lô review (`POST /reviews/ingest` kèm `Idempotency-Key`) → truy vấn danh sách review có lọc và `ETag` → tạo job phân tích (`202` + `Location`) → xem kết quả phân tích và hỏi đáp trên review.
3. Minh họa xử lý lỗi và bảo mật: gửi thiếu token (`401`), dùng token tài khoản khác xem phân tích (`403`), truyền sai tham số (`400`/`422`), tái sử dụng `Idempotency-Key` khác payload (`409`) và vượt giới hạn đăng nhập (`429` + `Retry-After`).
4. Chạy trực tiếp trên terminal bộ test tự động (`npm.cmd --prefix backend run lint`, Vitest và 25 test Python của `ai-service`).

## D. Tiến độ, vấn đề cần hỗ trợ và kế hoạch tuần tới

- **Việc đã làm:** Hoàn thiện toàn bộ nghiệp vụ MVP và dịch vụ AI thật (commits `5589680`, `0c51bff`, `8dadcca`), cập nhật `docs/openapi.yaml` (`8154262`), `README.md`, Postman collection và chạy pass toàn bộ 31/31 unit/integration test cục bộ kèm ảnh chụp thực tế.
- **Việc chưa xong:** Tích hợp thêm bước chạy `ai-service` Python `unittest` vào GitHub Actions CI, đo p95 dưới tải trên Grafana và hoàn thiện bộ slide thuyết trình cuối kỳ.
- **Vấn đề cần hỗ trợ:** Mong thầy góp ý thêm về cách thiết kế snapshot review cho mỗi lượt phân tích, cấu trúc API `/analyses/{id}/chat` và tiêu chí đánh giá bộ mô hình AI khi bảo vệ cuối kỳ.
- **Kế hoạch tuần 15:** Bổ sung job test Python vào CI, cấu hình Grafana provisioning + đo tải p95, rà soát tài liệu và đóng gói bản demo cuối kỳ.

## E. Bằng chứng thực thi

### 1. Kết quả chạy Backend Lint, Vitest (6/6 Pass) và AI Service Unittest (25/25 Pass)
![Automated Tests Pass](evidence/week14-tests-real.jpg)

### 2. Giao diện Swagger UI (`http://localhost:8000/docs`)
![Swagger UI](evidence/swagger-ui.png)

### 3. Phản hồi thực tế các mã HTTP trên Docker Compose

- **`202 Accepted`** (`POST /api/v1/reviews/ingest` kèm `Idempotency-Key`):
  ![202 Accepted](evidence/w14-202-ingest.jpg)

- **`200 OK`** (`GET /api/v1/products/67890/reviews?limit=5` kèm `ETag` và `next_cursor`):
  ![200 OK](evidence/w14-200-reviews.jpg)

- **`400 Bad Request`** (tham số `fields` không hợp lệ):
  ![400 Bad Request](evidence/w14-400-bad-request.png)

- **`401 Unauthorized`** (thiếu Bearer JWT):
  ![401 Unauthorized](evidence/w14-401-unauthorized.png)

- **`403 Forbidden`** (tài khoản khác truy cập phân tích của chủ sở hữu):
  ![403 Forbidden](evidence/09-403-forbidden.png)

- **`404 Not Found`** (sản phẩm không tồn tại):
  ![404 Not Found](evidence/w14-404-not-found.png)

- **`409 Conflict`** (tái sử dụng `Idempotency-Key` với payload khác):
  ![409 Conflict](evidence/w14-409-conflict.png)

- **`422 Unprocessable Content`** (validation Zod strict thất bại):
  ![422 Unprocessable Content](evidence/w14-422-unprocessable.png)

- **`429 Too Many Requests`** (vượt rate limit đăng nhập, kèm header `Retry-After`):
  ![429 Too Many Requests](evidence/w14-429-rate-limit.jpg)
