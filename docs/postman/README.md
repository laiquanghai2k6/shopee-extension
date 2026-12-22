# Kiểm thử API bằng Postman

Import `Shopee-Review-Analyzer.postman_collection.json` vào Postman. Biến `base_url` mặc định là `http://127.0.0.1:8000`. Các biến dữ liệu được lưu ở cấp collection.

## Chạy các luồng chức năng

1. Khởi động backend, PostgreSQL, Redis, worker và ai-service bằng `docker compose up --build -d`.
2. Chạy lần lượt folder 00, 01, 02, 05, 06, 07. Folder 01 tạo tài khoản và sản phẩm mẫu. Folder 05 đợi analysis hoàn tất, sau đó thử chat, profile, phân trang và lọc review.
3. Trong Collection Runner, bước chờ của folder 05 thử tối đa 60 lần, mỗi lần cách 3 giây. Khi gửi thủ công, gọi lại đến khi trạng thái là `done` rồi tiếp tục. Nếu job thất bại, xem log worker và ai-service.
4. Folder 06 kiểm tra dữ liệu ở các giới hạn. Folder 07 tạo job riêng với thông tin sản phẩm và danh sách review.

Ingest trả 200 sau khi lưu. Tạo analysis trả 202 khi job được đưa vào hàng đợi. Các lần chạy tạo dữ liệu mẫu trong cơ sở dữ liệu. Tránh chạy liên tục khi giới hạn đăng ký hoặc đăng nhập đang có hiệu lực.

Folder 03 có các kiểm tra lỗi và tài khoản thứ hai. Một số request phụ thuộc dữ liệu của folder 01.

## Kiểm tra biên bổ sung

Chạy folder 08 rồi 09 sau folder 01. Folder 08 tạo sản phẩm riêng có 101 review, kiểm tra batch, dữ liệu sai, phân trang đến trang cuối và bộ lọc. Folder 09 kiểm tra analysis, chat, trạng thái hoàn tất và cache. Request chat ngay sau khi tạo job có thể nhận 200 nếu worker đã xử lý xong, hoặc 409 nếu còn chờ.

Kiểm thử thời gian cache có kiểm soát nằm trong `backend/test/recommendation-profile.test.ts` và chạy cùng `npm run test:unit` ở thư mục backend.

Không lưu token thật vào file collection khi chia sẻ. Swagger của backend có tại `http://127.0.0.1:8000/docs`.

Xem [báo cáo bao phủ](coverage-report.md) để biết phạm vi và kết quả chạy đã xác minh.
