# Báo cáo tiến độ Tuần 13 · Shopee Review Analyzer

Ngày chuẩn bị: 30/11/2026. Mục tiêu: biến demo thu thập review thành backend có PostgreSQL và một luồng nghiệp vụ end-to-end: register/login → ingest → truy vấn → tạo và xem phân tích.

## Đã triển khai

| Hạng mục | Bằng chứng trong mã nguồn |
| --- | --- |
| Backend NestJS, migration, seed và schema | `backend/src/app.ts`, `backend/src/migrate.ts`, `backend/drizzle/0000_init.sql`, `backend/src/seed.ts` |
| Xác thực, phân quyền theo chủ sở hữu | `backend/src/auth.ts`, `backend/src/analyses.ts` |
| Ingest upsert, truy vấn cursor, phân tích BullMQ | `backend/src/reviews.ts`, `backend/src/worker.ts` |
| Xử lý lỗi, rate limit, quan sát | `backend/src/platform.ts`, `observability/` |
| Extension MAIN world giữ XHR, batch, login, popup | `extension/src/page.ts`, `extension/src/background.ts`, `extension/src/popup.ts` |
| Bộ test tương đương Postman: happy/negative paths | `backend/test/core.test.ts`, `backend/test/api.e2e.test.ts` |
| OpenAPI | `backend/src/main.ts`, Swagger `/docs` |

API dùng danh từ số nhiều, prefix `/api/v1`; response 202 cho ingest và job, 201 cho register, 401 khi thiếu JWT, 403 khi xem phân tích của người khác, 422 khi dữ liệu sai, 429 khi vượt rate. DTO strict chỉ nhận field được định nghĩa. `password_hash` không nằm trong response. Dữ liệu thật được ghi qua Drizzle và SQL migration, không dùng JSON dựng sẵn. Phân tích `MockAiClient` chỉ là bước giả lập đúng contract.

## Chưa xác nhận / cần hoàn tất trước buổi học

Máy thực hiện hiện chặn truy cập npm registry (`EACCES`), Docker daemon không chạy, nên chưa cài dependency, chưa chạy TypeScript build, test hay demo DB thật tại đây. Nhóm cần thực hiện lệnh trong README trên máy/CI có npm và Docker, giữ log `npm test`, chụp Swagger và response 201 → 202 → 200, rồi ghi commit/PR URL vào báo cáo nộp. Chưa có nhận xét giảng viên Tuần 12 hay thông tin thành viên; cần bổ sung nhận xét, phân công, issue/PR và tiến độ thực tế, không suy đoán thay nhóm. Các rủi ro cần chú ý: Shopee có thể đổi cấu trúc API/field; ID extension thay đổi giữa máy; Redis/BullMQ có thể gián đoạn; mô hình AI hiện là mock.

## Demo và kế hoạch

Theo README: khởi động 6 container, chạy seed, mở `/docs`, register lấy JWT, ingest 1 review, GET review, POST phân tích, GET job đến khi `done`, sau đó thử bỏ token và dùng token user khác. Đây là tối thiểu ba operation nối tiếp trên PostgreSQL thật khi môi trường chạy. Tuần 14: chốt contract với giảng viên, đo p95 thật, thử lỗi job/Redis và thêm AI service thực. Tuần 15: hoàn thiện tài liệu, deploy và demo ổn định. Dùng [dàn slide](week13-slides.md) cho buổi báo cáo.
