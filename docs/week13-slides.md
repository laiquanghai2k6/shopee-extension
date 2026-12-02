# Dàn thuyết trình Tuần 13 (6 slide)

## Slide 1 · Bài toán và phạm vi

Shopee review → dữ liệu chuẩn hóa → phân tích cảm xúc. Hai tiện ích: extension phân tích lưu review vào PostgreSQL, collector lưu JSON thô vào `received/`. Luồng người dùng phân tích gồm đăng nhập, lưu batch review, tạo job, xem kết quả.

## Slide 2 · Luồng dữ liệu

XHR trang Shopee (MAIN) → content → background (JWT, batch tối đa 50) → NestJS ghi PostgreSQL rồi trả `200`. Sau batch cuối, POST analysis trả `202` + Location → Redis/BullMQ → worker gọi AI service → GET analysis đến khi `done`. Extension không gọi GET danh sách review.

## Slide 3 · Database và contract

`users` 1:N `analyses`; `products` 1:N `reviews`, 1:N `analyses`. Unique `rating_id`. Ingest ghi xong transaction trước khi trả `200 OK`; tạo job phân tích trả `202 Accepted` vì worker chưa xử lý xong. API GET danh sách review vẫn có để kiểm tra dữ liệu, ngoài luồng chính.

## Slide 4 · Demo thực tế

Chạy `/readyz`; đăng nhập extension → gửi các batch review (`200` sau khi lưu từng batch) → tạo analysis (`202`) → GET `/analyses/:id` đến `done`. Có thể demo collector riêng và kiểm tra file `received/`. Chụp lại phản hồi ingest `200` thay ảnh `02-202-ingest.png` cũ.

## Slide 5 · Xác thực, lỗi và kiểm thử

JWT `sub`/`exp`, bcrypt, phân quyền chủ sở hữu; Zod strict, phản hồi `application/problem+json`, Redis 429. Test ingest/auth/authz/429; trình chiếu log chạy test của đúng commit nộp.

## Slide 6 · Tiến độ và rủi ro

AI service hiện nạp checkpoint cảm xúc Shopee cục bộ. Cần kiểm chứng runtime của bản nộp, đánh giá model trên dữ liệu đa sản phẩm và đo p95 bằng traffic thực. Rủi ro: API Shopee thay đổi, Redis/AI service gián đoạn, nhãn yếu suy từ số sao.
