Current two-extension setup: docs/two-extensions.md. The single-extension instructions below describe an older flow.

# Shopee Review Analyzer · Tuần 13

Chrome extension MV3 lấy review từ Shopee bằng XHR ở `MAIN world`, gửi qua content script → service worker → NestJS API → PostgreSQL. Worker BullMQ phân tích bất đồng bộ. Mã XHR và các query parameters trong `extension/src/page.ts` giữ cùng hành vi với bản demo ban đầu.

## Chạy nhanh

Yêu cầu Node.js 24, Docker Compose và Chrome. Sao chép `.env.example` thành `.env`, đặt `POSTGRES_PASSWORD`, `JWT_SECRET` (ít nhất 32 ký tự) và `EXTENSION_ID` (32 chữ a–p từ `chrome://extensions`). Không commit `.env`.

Nếu mật khẩu hoặc `JWT_SECRET` trong `.env` chứa `$` trước tên biến (ví dụ `$XU`), hãy viết `$$` để Compose giữ nguyên dấu `$`; kiểm tra cấu hình bằng `docker compose config --quiet`. Khi build chậm ở `npm install`, chạy `docker compose --progress plain build backend` để thấy log tải gói và lỗi mạng cụ thể.

```powershell
docker compose up --build -d
docker compose exec backend node dist/seed.js
cd extension
npm install
Copy-Item .env.example .env.local
npm run build
```

Trong `chrome://extensions`, bật Developer mode → Load unpacked → chọn **`extension/dist`**. Lấy ID extension, điền vào `.env` ở gốc và chạy `docker compose up --build -d backend worker` để backend áp dụng migration và CORS đúng ID. Trước khi dùng nút **Lấy đánh giá** trên Shopee, mở popup và đăng ký email/mật khẩu, đăng nhập, hoặc chọn **Tiếp tục với Google**. Phiên tài khoản hết hạn sau một giờ và cần đăng nhập lại. Shopee login chỉ phục vụ XHR lấy review, không xác thực với backend. JWT khách cũ không còn được chấp nhận.

Để bật Google OAuth: tạo OAuth client loại **Chrome Extension** trong Google Cloud cho đúng ID extension, điền client ID vào `GOOGLE_CLIENT_ID` trong `.env` ở gốc và `VITE_GOOGLE_CLIENT_ID` trong `extension/.env.local`, rồi build lại extension và backend. Cấu hình OAuth consent screen và thêm tài khoản thử nghiệm nếu ứng dụng còn ở chế độ Testing. Cùng một địa chỉ email đã đăng ký bằng mật khẩu không được tự động gắn với Google; hãy đăng nhập bằng mật khẩu cho tài khoản đó. Giữ ID extension cố định giữa các lần build/cài đặt.

API docs: `http://localhost:8000/docs`; readiness: `http://localhost:8000/readyz`; Prometheus: `http://localhost:9090`; Grafana: `http://localhost:3000`. Grafana cần thêm Prometheus data source tại `http://prometheus:9090` trong container.

Chọn **Tất cả số sao** hoặc **1–5 sao** cạnh nút **Lấy đánh giá** trên trang sản phẩm. Extension lấy tối đa 200 review đầu tiên Shopee trả về cho bộ lọc đã chọn, rồi lưu bản JSON gốc tại `received/` ở thư mục gốc dự án; nút này không ghi review vào PostgreSQL. File lọc sao có hậu tố `1star_`, `2star_`, v.v. Docker Compose gắn thư mục này vào backend; không cần chạy `legacy/server.py`. Vì dữ liệu chỉ nằm trong file, tính năng **Phân tích sản phẩm này** tạm ẩn trong popup (API phân tích hiện đọc review từ database). Sau khi sửa source extension hoặc backend, chạy `docker compose up --build -d backend` và `npm run build` trong `extension/`, rồi bấm Reload cho tiện ích ở `chrome://extensions` và tải lại trang Shopee.

## Demo Tuần 13 (database thật)

```powershell
$base = 'http://localhost:8000/api/v1'
$email = "demo-$([guid]::NewGuid().ToString('N'))@example.com"
$body = @{ email = $email; password = 'demo-password-123' } | ConvertTo-Json
$registration = Invoke-RestMethod "$base/auth/register" -Method Post -ContentType 'application/json' -Body $body
$token = $registration.access_token
$headers = @{ Authorization = "Bearer $token"; 'Idempotency-Key' = [guid]::NewGuid().ToString() }
$review = @{ shop_id='12345'; item_id='67890'; rating_id="$(Get-Random -Minimum 100000000 -Maximum 999999999)"; rating_star=5; comment='Đóng gói tốt'; author_username='buyer'; ctime=[DateTimeOffset]::UtcNow.ToUnixTimeSeconds(); has_media=$false; like_count=0; variation=$null }
$batch = @{ reviews=@($review) } | ConvertTo-Json -Depth 5
Invoke-RestMethod "$base/reviews/ingest" -Method Post -Headers $headers -ContentType 'application/json' -Body $batch
$job = Invoke-WebRequest "$base/products/67890/analyses" -Method Post -Headers @{Authorization="Bearer $token"; 'Idempotency-Key'=[guid]::NewGuid().ToString()}
$job.Headers.Location
Invoke-RestMethod "http://localhost:8000$($job.Headers.Location)" -Headers @{Authorization="Bearer $token"}
```

Luồng chính: register → ingest (ghi xong, 200) → create analysis (202) → GET analysis đến khi hoàn tất. API liệt kê review chỉ phục vụ kiểm tra dữ liệu. Phân tích đầu tiên có thể là `queued`/`running`; gọi GET lại sau vài giây. Test âm: bỏ Authorization ở ingest → `401`; dùng token user khác GET analysis → `403`; batch 51 reviews → `422`; gửi quá 5 login/phút theo IP → `429` kèm `Retry-After`. Response lỗi là `application/problem+json`. `Idempotency-Key` hỗ trợ ingest và tạo analysis: cùng key, cùng payload trả cùng kết quả trong 24 giờ. Key được gắn với user; key cũ với payload khác trả `409`.

## API và vận hành

| Method | Path | Mục đích |
| --- | --- | --- |
| POST | `/api/v1/auth/register`, `/api/v1/auth/login` | Tạo tài khoản / JWT có `sub`, `exp` |
| POST | `/api/v1/auth/google` | Xác minh Google access token và cấp JWT tài khoản |
| POST | `/api/v1/reviews/ingest` | Batch 1–50, upsert `rating_id`, trả `{accepted,duplicated}` |
| GET | `/api/v1/products/{itemId}/reviews` | Cursor, `limit` 20–100, `rating_star`, `has_media`, `sort=newest\|oldest`, `fields=rating_id,comment` |
| POST | `/api/v1/products/{itemId}/analyses` | Job 202 và `Location` |
| GET | `/api/v1/analyses/{id}` | Chủ sở hữu xem status / result |

`X-API-Version-Served: 1` trên mọi response. `@Deprecated(sunsetDate, successor)` có sẵn cho endpoint cần ngừng hỗ trợ; khi áp dụng sẽ thêm `Sunset`, `Deprecation`, `Link`, sau sunset trả `410`. GET hỗ trợ `ETag`; danh sách cache riêng 30 giây, job đang chạy `no-store`. JWT đặt trong `chrome.storage.local`; không lưu mật khẩu. Nếu dùng host API khác localhost, đặt `VITE_API_BASE_URL` trong `extension/.env.local` rồi build để host permission được tạo đúng origin.

Worker hiện gọi model cảm xúc Shopee qua `ai-service`. Xem [hướng dẫn triển khai model](ai-service/README.md). Kết quả gồm phân bố cảm xúc và review minh họa; chưa có mô hình phát hiện review giả.

## Kiểm thử

```powershell
cd backend
npm install
$env:DATABASE_URL='postgres://app:app@localhost:5432/reviews'
$env:REDIS_URL='redis://localhost:6379'
$env:JWT_SECRET='local-test-secret-at-least-32-characters'
$env:EXTENSION_ID='aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
npm run db:migrate
npm run lint
npm test
npm run build
cd ../extension
npm install
npm run lint
npm run build
```

CI chạy lint → e2e với PostgreSQL và Redis → build/push image GHCR theo commit SHA. OpenAPI cập nhật qua Nest Swagger tại `/docs`; phép đo RED tại `/metrics`, cảnh báo p95 > 1 giây liên tục 5 phút. Không đặt database hoặc credential thật trong test. Trong repo mới chưa có remote GitHub; thêm remote/push bằng tài khoản của nhóm để chạy workflow.



