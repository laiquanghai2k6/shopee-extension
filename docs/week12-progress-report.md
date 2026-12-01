# Báo cáo Tiến độ Tuần 12 · Shopee Review Analyzer

- **Mốc:** Tuần 12 — Phân tích yêu cầu & Thiết kế API (Design Review)
- **Repository:** https://github.com/laiquanghai2k6/shopee-extension
- **Ngày cập nhật:** 01/12/2026

---

## 1. Công việc đã hoàn thành (kèm bằng chứng)

| Hạng mục | Trạng thái | Bằng chứng trong repository |
| --- | --- | --- |
| Project Brief (bài toán, consumers, use cases, MVP scope, kế hoạch & rủi ro) | Hoàn thành | `docs/week12-project-brief.md` |
| Thiết kế Resource Model, ERD, khác biệt Resource vs DB Schema & Kiến trúc hệ thống | Hoàn thành | `docs/week12-design.md`, `backend/src/schema.ts` |
| API Contract (OpenAPI 3.0.3 đầy đủ schema & mã lỗi) | Hoàn thành | `docs/openapi.yaml` (commit `8154262`) |
| Swagger UI & Backend API chạy thử được thực tế | Hoàn thành | `backend/src/main.ts` (`http://localhost:8000/docs`), `docker-compose.yml` |
| Dàn nội dung slide Design Review (8 slide) | Hoàn thành | `docs/week12-slides.md` |
| Khởi tạo Git repo, README, CODEOWNERS, CI workflow | Hoàn thành | `README.md`, `.github/CODEOWNERS` (commit `261c962`), `.github/workflows/ci.yml` (PR `#1`, commit `6d96558`) |

## 2. Công việc chưa hoàn tất / Cần bổ sung trước giờ nộp

- [ ] Xuất dàn slide `docs/week12-slides.md` sang file trình chiếu (`.pptx` / PDF) kèm hình ảnh xuất từ 3 sơ đồ Mermaid.

## 3. Vấn đề gặp phải & Đề xuất hỗ trợ

- **Lệch `EXTENSION_ID` giữa các máy phát triển:** Khi dùng Chrome Load unpacked, mỗi máy sinh ra một ID 32 ký tự khác nhau dẫn đến lỗi CORS và Google OAuth nếu không cập nhật `.env`. Nhóm đã chuẩn hóa hướng dẫn cấu hình `.env` theo từng máy trong `README.md`; cần cân nhắc cố định trường `"key"` trong `manifest.json` hoặc thống nhất OAuth Client ở giai đoạn sau.
- **Chính sách ExecutionPolicy trên Windows PowerShell:** Một số máy chặn `npm.ps1` (khắc phục bằng `npm.cmd` hoặc `Set-ExecutionPolicy`).
- **Mong muốn giảng viên góp ý:** Xác nhận ranh giới MVP, cấu trúc API contract (`docs/openapi.yaml`) và hướng tách AI service riêng bằng `HttpAiClient` cho Tuần 14.

## 4. Kế hoạch tuần tới (Tuần 13)

1. Chốt chỉnh sửa theo nhận xét Design Review Tuần 12 của giảng viên.
2. Chạy và kiểm chứng đầy đủ bộ test E2E (`backend/test/api.e2e.test.ts`) trên PostgreSQL và Redis thật, lưu log kết quả test.
3. Kiểm thử luồng end-to-end từ Chrome Extension (lấy review thật trên Shopee → gửi batch → tạo và xem kết quả phân tích) và thu thập metrics p95 trên Prometheus/Grafana.

## 5. Bằng chứng đính kèm (Ảnh chụp & API Response thực tế)

### Ảnh chụp Swagger UI (`http://localhost:8000/docs`)
![Swagger UI](evidence/swagger-ui.png)

### Ảnh chụp thực tế từng mã HTTP (`curl.exe` trên Docker Compose + PostgreSQL + Redis)

- **201 Created** (`POST /api/v1/auth/register`):
  ![201 Created](evidence/01-201-register.png)
- **202 Accepted** (`POST /api/v1/reviews/ingest`):
  ![202 Accepted Ingest](evidence/02-202-ingest.png)
- **200 OK** (`GET /api/v1/products/67890/reviews`):
  ![200 OK List Reviews](evidence/03-200-list-reviews.png)
- **304 Not Modified** (`If-None-Match` khớp `ETag`):
  ![304 Not Modified](evidence/04-304-not-modified.png)
- **202 Accepted + `Location`** (`POST /api/v1/products/67890/analyses`):
  ![202 Accepted Create Analysis](evidence/05-202-create-analysis.png)
- **200 OK** (`GET /api/v1/analyses/{id}` — Worker xử lý xong `done`):
  ![200 OK Get Analysis](evidence/06-200-get-analysis.png)
- **400 Bad Request** (tham số `fields` không hợp lệ):
  ![400 Bad Request](evidence/07-400-bad-request.png)
- **401 Unauthorized** (thiếu Bearer JWT):
  ![401 Unauthorized](evidence/08-401-unauthorized.png)
- **403 Forbidden** (tài khoản khác truy cập phân tích của chủ sở hữu):
  ![403 Forbidden](evidence/09-403-forbidden.png)
- **404 Not Found** (sản phẩm không tồn tại):
  ![404 Not Found](evidence/10-404-not-found.png)
- **409 Conflict** (tái sử dụng `Idempotency-Key` với payload khác):
  ![409 Conflict](evidence/11-409-conflict.png)
- **422 Unprocessable Content** (validation Zod strict thất bại):
  ![422 Unprocessable Content](evidence/12-422-unprocessable.png)
- **429 Too Many Requests** (vượt rate limit login, kèm `Retry-After`):
  ![429 Too Many Requests](evidence/13-429-rate-limit.png)
