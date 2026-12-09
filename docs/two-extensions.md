# Hai tiện ích Shopee

## Cài đặt

Tại thư mục gốc, cấu hình `.env` với `EXTENSION_ID` cho tiện ích phân tích, `COLLECTOR_EXTENSION_ID` cho tiện ích thu thập. Hai ID lấy từ `chrome://extensions` sau khi Load unpacked. Backend lưu JSON vào `received/` qua volume trong Docker Compose. Không cần tài khoản cho tiện ích thu thập.

```powershell
cd extension
npm install
Copy-Item .env.example .env.local  # chỉ chạy lần đầu nếu chưa có file này
npm run build
```

Trong `chrome://extensions` → bật Developer mode → Load unpacked hai thư mục:

- `extension/dist`: tiện ích phân tích, có popup đăng nhập.
- `collector/dist`: tiện ích thu thập, không có popup đăng nhập.

Ghi từng ID vào `.env` ở thư mục gốc rồi chạy `docker compose up --build -d backend worker`. Khi sửa source tiện ích, chạy lại `npm run build` trong `extension/`, Reload **cả hai** trong `chrome://extensions` và tải lại trang sản phẩm Shopee. Khi sửa backend, chạy `docker compose up --build -d backend worker`.

## Cách hoạt động

| Tiện ích | Nút trên trang sản phẩm | Đích dữ liệu | Đăng nhập |
| --- | --- | --- | --- |
| Phân tích | Phân tích sản phẩm | Chọn tổng số review Shopee, chia chỉ tiêu cho 5 mức sao rồi bù từ các mức còn review → PostgreSQL → BullMQ → worker AI. Popup hiển thị số yêu cầu, số thu thập, phân bố sao và kết quả. | Có |
| Thu thập | Thu thập review (chọn số sao) | Tối đa 1.000 review mỗi mức sao → chia file JSON trong `received/` | Không |

Hai tiện ích dùng chung mã XHR lấy review, nhưng có kênh thông điệp riêng để không cùng tải một yêu cầu khi cài cả hai. File thu thập giữ dạng review Shopee gốc; `python ai-service/scripts/prepare_shopee.py` đọc các file JSON trong `received/` và loại trùng theo ID review.

Endpoint `POST /api/v1/reviews/archive` không yêu cầu JWT nhưng chỉ nhận `Origin: chrome-extension://<COLLECTOR_EXTENSION_ID>`; backend Docker chỉ mở port 8000 trên `127.0.0.1`. Không công khai endpoint này trên Internet. Một lần thu thập lỗi giữa chừng có thể đã lưu một số file; chạy lại sẽ tạo file mới, bước chuẩn bị dữ liệu loại trùng.

Worker dùng `ai-service` để nạp checkpoint cảm xúc Shopee; xem [hướng dẫn cài bộ AI đã huấn luyện](../README.md#4-cài-model-và-chạy-dự-án). Nếu service chưa chạy, job phân tích sẽ thất bại thay vì trả kết quả giả.
