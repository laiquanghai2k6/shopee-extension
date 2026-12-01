# Dàn thuyết trình Tuần 13 (6 slide)

## Slide 1 · Bài toán và phạm vi

Shopee review → dữ liệu chuẩn hóa → truy vấn và phân tích. Consumer: extension và người dùng popup. MVP: login, ingest, list, job.

## Slide 2 · Luồng dữ liệu

XHR trang Shopee (MAIN) → content → background (JWT, batch) → NestJS → PostgreSQL. POST analysis → Redis/BullMQ → worker → result. Giữ nguyên query lấy review demo.

## Slide 3 · Database và contract

`users` 1:N `analyses`; `products` 1:N `reviews`, 1:N `analyses`. Unique `rating_id`, index `(product_id, ctime)`. Swagger `/docs`, cursor/filters, HTTP 201/202/4xx.

## Slide 4 · Demo thực tế

Chạy `/readyz`; register → ingest → GET review → tạo analysis → GET đến `done`. Chỉ trình chiếu sau khi chạy thành công trên database thật; xem kịch bản PowerShell trong README.

## Slide 5 · Xác thực, lỗi và kiểm thử

JWT `sub`/`exp`, argon2 hoặc bcrypt (đang dùng bcrypt), phân quyền chủ sở hữu; Zod strict, RFC 7807, Redis 429. Test ingest/auth/authz/pagination/429; trình chiếu log chạy test thật.

## Slide 6 · Tiến độ và rủi ro

Code hoàn thiện theo bảng báo cáo; kiểm chứng runtime chờ npm và Docker. Bổ sung feedback Tuần 12, tên thành viên/PR thật. Rủi ro: API Shopee thay đổi, Redis gián đoạn, mock AI. Tuần 14 tích hợp AI thực và kiểm thử tải.
