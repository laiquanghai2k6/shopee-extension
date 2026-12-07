# Kiểm thử API bằng Postman

Import `Shopee-Review-Analyzer.postman_collection.json` vào Postman. Collection dùng biến `base_url` mặc định là `http://127.0.0.1:8000`, không cần import Environment riêng. Các biến tài khoản, JWT, review và analysis ID được lưu trong **collection variables** khi chạy.

## Chuẩn bị

1. Ở thư mục gốc dự án, chạy `docker compose up --build -d` và kiểm tra `docker compose ps`. Backend, PostgreSQL, Redis, worker và ai-service cần hoạt động để thấy kết quả phân tích.
2. Trong Postman, mở folder **00 - Kiểm tra dịch vụ** và chạy `Liveness`, `Readiness`.
3. Mở folder **01 - Luồng chính**, bấm Send lần lượt từ request 1 đến 5. Request 1 tạo email, item ID, review mẫu và các idempotency key mới; request 1–2 tự lưu JWT. Request 4 tự lưu analysis ID.
4. Request 5 có thể trả `queued` hoặc `running` vì AI xử lý bất đồng bộ. Bấm Send lại sau vài giây cho đến `done` hoặc `failed`. Nếu `failed`, kiểm tra `docker compose logs worker ai-service`.

Review trong collection là dữ liệu mẫu do Postman tạo để thử API; không cần mở Shopee. Ingest trả **200** sau khi đã ghi PostgreSQL. Tạo analysis mới trả **202** vì job chưa xử lý xong.

Nếu request ingest vẫn trả **202**, container backend đang chạy mã cũ so với `backend/src/reviews.ts` hiện tại. Chạy `docker compose up --build -d backend worker`, đợi `/readyz` hoạt động rồi thử lại từ request 1. Giữ assertion `200` để phát hiện đúng sự lệch phiên bản này.

## Các folder khác

- **02 - Kiểm tra API phụ trợ:** danh sách review, ETag và gửi lại cùng Idempotency-Key. Chạy sau folder 01. Danh sách review là endpoint kỹ thuật, không nằm trong luồng người dùng của extension.
- **03 - Trường hợp lỗi:** thiếu token, sai mật khẩu, batch 51, xung đột idempotency và quyền xem analysis. Chạy sau folder 01; request đăng ký tài khoản thứ hai đặt trước request kiểm tra `403`.
- **04 - Tùy chọn / cần cấu hình:** Google OAuth cần `GOOGLE_CLIENT_ID` ở backend và biến `google_access_token` thật. Collector archive cần `COLLECTOR_EXTENSION_ID` trong `.env` và biến `collector_extension_id` trùng khớp; request này **tạo file trong `received/`**. Không chạy cả folder khi chưa cấu hình.

Nếu chạy toàn bộ folder 01 bằng Collection Runner, bước GET cuối chỉ kiểm tra trạng thái hợp lệ; do job bất đồng bộ, Runner không tự đợi tới `done`. Gọi lại request 5 bằng tay để xem kết quả. Khi chạy lại folder 01, request 1 tạo tài khoản và sản phẩm mới. Nếu thử nhiều lần liên tiếp, giới hạn đăng ký/đăng nhập 5 request/phút theo IP có thể trả `429`; đợi hết thời gian ở `Retry-After`.

Không lưu token Google hoặc mật khẩu thật vào collection trước khi chia sẻ. API Swagger của bản chạy ở `http://127.0.0.1:8000/docs`.
