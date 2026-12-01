# Project Brief · Tuần 12 · Shopee Review Analyzer

## 1. Bài toán thực tế & Giá trị mang lại

- **Vấn đề thực tế:** Khi mua hàng trên Shopee, một sản phẩm phổ biến thường có hàng trăm đến hàng nghìn lượt đánh giá. Người mua mất nhiều thời gian đọc thủ công, khó tổng hợp cảm xúc chung theo từng nhóm sao/phân loại hàng và dễ bị đánh lừa bởi đánh giá ảo (seeding/fake review).
- **Giải pháp & Giá trị:** Xây dựng hệ thống **Shopee Review Analyzer** gồm **Chrome Extension MV3** và **Backend REST API** cho phép:
  1. Thu thập trực tiếp đánh giá sản phẩm ngay trên trang Shopee của người dùng.
  2. Chuẩn hóa, chống trùng lặp và lưu trữ tập trung trong PostgreSQL để lọc/truy vấn nhanh.
  3. Kích hoạt phân tích bất đồng bộ (sentiment, điểm nghi vấn đánh giá giả `fake_score`, danh sách review dẫn chứng `evidence`) thông qua hàng đợi Worker, sẵn sàng tích hợp mô hình AI/NLP thật.

## 2. API Consumers (Đối tượng sử dụng API)

| Consumer | Vai trò & Tương tác với API |
| --- | --- |
| **Chrome Extension MV3** (`extension/`) | Consumer chính: Popup UI gọi `/auth/*`, `/products/{itemId}/analyses`, `/analyses/{id}`; Service Worker gọi `POST /reviews/ingest` theo batch 50 review. |
| **Developer / QA / CI** | Gọi và kiểm thử API qua Swagger UI (`/docs`), OpenAPI contract (`docs/openapi.yaml`) và bộ E2E test (`backend/test/`). |
| **Hệ thống giám sát (Prometheus / Grafana)** | Scrape `/metrics` định kỳ và kiểm tra sức khỏe dịch vụ qua `/livez`, `/readyz`. |

## 3. Use cases chính & Luồng nghiệp vụ trọng tâm

### 5 Use cases chính
1. **UC1 — Đăng ký / Đăng nhập tài khoản:** Người dùng tạo tài khoản bằng Email + Mật khẩu hoặc đăng nhập bằng Google OAuth để nhận JWT (hạn 1 giờ).
2. **UC2 — Thu thập & đẩy lô đánh giá (Ingest):** Extension kéo tối đa 200 đánh giá từ trang sản phẩm Shopee, chia thành batch 1–50 review và đẩy lên Backend (upsert chống trùng `rating_id`, hỗ trợ `Idempotency-Key`).
3. **UC3 — Truy vấn & lọc đánh giá sản phẩm:** Lấy danh sách review của một `itemId` với phân trang cursor, lọc theo số sao (`rating_star`), có media (`has_media`), sắp xếp (`newest`/`oldest`) và chọn trường (`fields`).
4. **UC4 — Khởi tạo job phân tích bất đồng bộ:** Yêu cầu phân tích đánh giá của một sản phẩm; API trả ngay `202 Accepted` kèm header `Location` và đẩy job vào hàng đợi Redis/BullMQ.
5. **UC5 — Theo dõi & xem kết quả phân tích:** Chủ sở hữu poll `GET /api/v1/analyses/{id}` để theo dõi trạng thái (`queued` → `running` → `done`/`failed`) và nhận kết quả phân tích.

### Luồng nghiệp vụ trọng tâm (Core Demo Flow)
```text
Register/Login (201/200) → POST /api/v1/reviews/ingest (202) → GET /api/v1/products/{itemId}/reviews (200) → POST /api/v1/products/{itemId}/analyses (202 + Location) → GET /api/v1/analyses/{id} (200)
```
Luồng này thể hiện đầy đủ vòng đời dữ liệu từ góc nhìn API consumer (Chrome Extension), bao gồm xác thực, ghi dữ liệu có chống trùng lặp, truy vấn có filter/pagination, xử lý bất đồng bộ và phân quyền chủ sở hữu.

## 4. Phạm vi MVP vs Ngoài phạm vi (Out of Scope)

| Thuộc phạm vi MVP | Ngoài phạm vi hiện tại (Out of Scope) |
| --- | --- |
| Xác thực tài khoản (Email/Password, Google OAuth, JWT HS256) | Phân quyền đa vai trò (Admin/Moderator), gộp tự động tài khoản Email & Google |
| Ingest batch 1–50 review/lần, upsert `rating_id`, `Idempotency-Key` 24h | Tự động crawl không cần trình duyệt / vượt cơ chế chống bot Shopee |
| Truy vấn review với cursor pagination, filter, sort, sparse `fields`, `ETag` | Tìm kiếm toàn văn (Full-text search) nâng cao trên bình luận |
| Job phân tích bất đồng bộ (BullMQ + Redis), `MockAiClient` + contract `HttpAiClient` | Huấn luyện & triển khai mô hình AI/ML thật phát hiện fake review (giai đoạn sau) |
| OpenAPI contract, Swagger UI, test tự động, Prometheus/Grafana cơ bản | Triển khai production đa vùng / auto-scaling |

## 5. Kế hoạch thực hiện (Tuần 13–15) & Rủi ro

### Kế hoạch Tuần 13–15
| Giai đoạn | Mục tiêu chính | Sản phẩm đầu ra |
| --- | --- | --- |
| **Tuần 12 (Hiện tại)** | Chốt yêu cầu, Resource Model, ERD, kiến trúc & OpenAPI contract | Project Brief, Design Doc, `docs/openapi.yaml`, Swagger UI, Slide Design Review |
| **Tuần 13** | Hoàn thiện Backend NestJS + PostgreSQL + Redis/BullMQ + Extension E2E trên DB thật | 6 Docker containers chạy ổn định, bộ test E2E (happy + negative paths), demo luồng đầy đủ |
| **Tuần 14** | Kiểm thử tải/độ trễ p95, xử lý lỗi Redis/Worker, tích hợp AI service thực (Python/HTTP) | Báo cáo đo p95 trên Grafana, `HttpAiClient` nối AI service thật |
| **Tuần 15** | Hoàn thiện tài liệu, tối ưu bảo mật/UI Extension, đóng gói demo cuối kỳ | Bản release ổn định, tài liệu đầy đủ và slide bảo vệ cuối kỳ |

### Rủi ro dự kiến & Phương án xử lý
| Rủi ro | Ảnh hưởng | Phương án xử lý |
| --- | --- | --- |
| Shopee thay đổi API/cấu trúc trường review | Extension không lấy được dữ liệu | Tách riêng tầng `page.ts` và `normalize.ts` để chỉ cần cập nhật bộ ánh xạ khi Shopee đổi schema |
| Chrome sinh `EXTENSION_ID` khác nhau giữa các máy | Lỗi CORS và Google OAuth khi chạy local | Cấu hình `EXTENSION_ID` qua `.env`, tài liệu hóa rõ cách cập nhật trong `README.md` |
| Redis/BullMQ gián đoạn hoặc job lỗi | Job phân tích bị treo ở `queued`/`running` | Bật AOF cho Redis, retry 3 lần với exponential backoff và chuyển trạng thái `failed` khi hết lượt |
| Dữ liệu review gửi trùng khi mất mạng | Trùng bản ghi trong database | Kết hợp `Idempotency-Key` (TTL 24h) và `UNIQUE(rating_id)` upsert trong transaction |
