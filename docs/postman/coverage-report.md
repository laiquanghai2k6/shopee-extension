# Báo cáo bao phủ API

Ngày kiểm tra 22/12/2026. Đối chiếu route trong backend với collection Postman 2.1.

| Endpoint | Folder |
| --- | --- |
| GET /livez | 00 |
| GET /readyz | 00 |
| GET /metrics | 00 |
| POST /api/v1/auth/register | 01, 03 |
| POST /api/v1/auth/login | 01, 03 |
| POST /api/v1/auth/google | Đã bỏ theo yêu cầu |
| POST /api/v1/reviews/ingest | 01, 02, 03, 05, 06 |
| GET /api/v1/products/:itemId/reviews | 02, 05, 06 |
| POST /api/v1/products/:itemId/analyses | 01, 02, 06, 07 |
| GET /api/v1/analyses/:id | 01, 05, 07 |
| POST /api/v1/analyses/:id/chat | 05, 06 |
| GET /api/v1/products/:itemId/recommendation-profile | 05, 06 |
| POST /api/v1/reviews/archive | Đã bỏ theo yêu cầu |

Collection có request cho 11/13 route. Google OAuth và Collector Archive đã được bỏ theo yêu cầu. Bổ sung luồng hỏi đáp và hỏi tiếp, profile có và hết hiệu lực cache theo số mẫu, phân trang, chọn trường, lọc sao và ảnh, ETag, giới hạn dữ liệu và analysis có thông tin sản phẩm. Folder 05 đợi job hoàn tất trong Runner.

## Biên chức năng bổ sung

| Nhóm | Folder | Trường hợp |
| --- | --- | --- |
| Ingest | 08 | Body rỗng, mảng rỗng, batch 1/49/50/51, sao 0/1/5/6, trùng, khác sản phẩm, ID sai và thiếu trường |
| Danh sách | 08 | Limit 1/100/0/101, đủ 101 ID qua hai trang, cursor sai, bộ lọc sao/ảnh và thứ tự |
| Analysis | 09 | Sản phẩm không tồn tại, danh sách ID rỗng hoặc không tìm thấy, UUID sai, kết quả sau `done` |
| Chat | 09 | Hỏi hợp lệ, rỗng, 300/301 ký tự, gửi ngay sau khi tạo job |
| Profile | 08–09 | Chưa có cache, có cache, thay đổi số mẫu, biên 0/1/300/301, thay đổi số review |

## Kết quả chạy

Newman đã chạy trên API tại `http://127.0.0.1:8000` với folder 00, 01, 02, 05, 06 và 07. Kết quả **44 request, 88 assertion đạt, 0 lỗi**. Lần chạy đầu phát hiện dữ liệu phân bố sao thiếu các khóa bắt buộc. Đã bổ sung đủ năm mức sao và chạy lại thành công.

Folder 03 chưa được chạy trong lần xác minh này. Docker không cho phép đọc trạng thái dịch vụ, dù API local có phản hồi.

Lần chạy bổ sung với folder 01, 08, 09 đạt **44 request, 90 assertion, 0 lỗi**. Chat ngay sau khi tạo job trả 409 trong lần chạy này. Bộ kiểm thử đơn vị đạt **24/24**, gồm các mốc tuổi cache đúng 14 ngày và quá 14 ngày 1 ms.

Bao phủ theo route không bảo đảm mọi tổ hợp dữ liệu hoặc trạng thái hệ thống đều đã được kiểm thử. Các trường hợp phụ thuộc thời gian, dịch vụ bên ngoài và cấu hình triển khai cần được xác minh trong môi trường tương ứng.
