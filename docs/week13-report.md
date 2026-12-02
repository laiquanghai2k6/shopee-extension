# Báo cáo tiến độ Tuần 13 — Shopee Review Analyzer

**Ngày cập nhật:** 02/12/2026
**Repository:** https://github.com/laiquanghai2k6/shopee-extension
**Phạm vi:** đối chiếu mã nguồn hiện tại. Ảnh API trong `docs/evidence/` phản ánh lần chạy đã chụp. Riêng ảnh `02-202-ingest.png` dùng mã 202 cũ, cần chụp lại phản hồi 200 khi trình diễn phiên bản mới.

## 1. Mục tiêu và kết quả

Hệ thống lấy đánh giá sản phẩm Shopee qua Chrome Extension, lưu đánh giá đã chuẩn hóa vào PostgreSQL và phân tích cảm xúc bất đồng bộ. Dự án hiện tách **hai tiện ích**:

| Thành phần | Chức năng | Nơi lưu |
| --- | --- | --- |
| `extension/` (phân tích) | Đăng nhập email/mật khẩu hoặc Google; lấy tối đa 200 review; gửi batch tối đa 50 review, tạo job và hiển thị kết quả | Review và kết quả trong PostgreSQL |
| `collector/` (thu thập) | Chọn tất cả hoặc 1–5 sao; lấy tối đa 1.000 review/lượt, lưu theo batch tối đa 100; không yêu cầu tài khoản | JSON gốc trong `received/`, **không ghi review vào PostgreSQL** |

Hai tiện ích dùng chung mã XHR Shopee nhưng có kênh thông điệp riêng. Kết quả hiện là **cảm xúc review** (tích cực, trung tính, tiêu cực), chưa phát hiện review giả và chưa có hỏi đáp sản phẩm.

**Luồng chính của người dùng:** đăng nhập → gửi tối đa 200 review theo các batch tối đa 50 → backend ghi xong từng batch vào PostgreSQL rồi trả `200 OK` → sau batch cuối, tạo analysis job và nhận `202 Accepted` cùng `Location` → gọi `GET /api/v1/analyses/{id}` để theo dõi trạng thái và đọc kết quả. PostgreSQL giữ dữ liệu đầu vào để worker đọc và để job có thể thử lại khi AI lỗi. Extension không gọi API danh sách review trong luồng này.

## 2. Công việc đã triển khai

| Hạng mục | Trạng thái trong mã nguồn | Bằng chứng |
| --- | --- | --- |
| API và lưu trữ | NestJS, Drizzle, PostgreSQL, migration chạy khi backend khởi động, Swagger `/docs` | `backend/src/main.ts`, `backend/src/schema.ts`, `backend/src/migrate.ts`, `docker-compose.yml` |
| Xác thực và phân quyền | Email/mật khẩu, Google OAuth, JWT; chỉ chủ sở hữu xem kết quả phân tích | `backend/src/auth.ts`, `backend/src/analyses.ts` |
| Ghi review | Ingest batch 1–50, upsert theo `rating_id`; transaction hoàn tất trước khi trả `200 OK` | `backend/src/reviews.ts`, `extension/src/background.ts` |
| Lưu dữ liệu thô | Archive kiểm tra Origin của collector và ghi JSON vào volume `received/` | `backend/src/archive.ts`, `collector/src/background.ts` |
| Hàng đợi và AI | BullMQ tạo job; worker đọc tối đa 200 review gần nhất và gọi `ai-service` qua HTTP, retry tối đa 3 lần | `backend/src/reviews.ts`, `backend/src/worker.ts`, `ai-service/server.py` |
| Quan sát, kiểm thử | `/livez`, `/readyz`, `/metrics`, Prometheus/Grafana; unit/E2E test và CI | `backend/src/app.ts`, `observability/`, `backend/test/`, `.github/workflows/ci.yml` |

API dùng prefix `/api/v1`. Các mã phản hồi gồm 201 (đăng ký), 200 (ingest đã lưu) và 202 (tạo job phân tích), 401 (thiếu/sai JWT), 403 (xem kết quả người khác), 409 (xung đột), 422 (payload không hợp lệ) và 429 (rate limit). `Idempotency-Key` áp dụng cho ingest và tạo job, lưu 24 giờ. Lỗi trả `application/problem+json`; `password_hash` không trả về client.

`GET /api/v1/products/{itemId}/reviews` vẫn có trong backend với cursor, bộ lọc và ETag để kiểm tra dữ liệu, nhưng **không phải use case của extension hiện tại**. Không dùng endpoint này làm một bước trong demo người dùng. Theo [RFC 9110, §15.3.3](https://www.rfc-editor.org/rfc/rfc9110#section-15.3.3), `202` nói yêu cầu đã được nhận nhưng xử lý chưa hoàn tất; số lượng bản ghi trong batch không phải lý do để trả `202`. Endpoint tạo analysis job phù hợp với `202` vì worker còn xử lý bất đồng bộ. Ingest hiện trả `200` sau khi đã ghi DB.

## 3. Dữ liệu và giới hạn mô hình

`ai-service/scripts/prepare_shopee.py` chuẩn bị `ai-service/data/clean/shopee.jsonl` từ các file collector lưu trong `received/`. `train_sentiment.py` fine-tune với file Shopee cục bộ; nhãn yếu suy từ số sao: 1–2 tiêu cực, 3 trung tính, 4–5 tích cực. Manifest `ai-service/models/sentiment/dataset.json` hiện ghi **4.920 dòng** cùng SHA-256 dữ liệu đầu vào. Checkpoint nền là `xlm-roberta-base`, không phải mô hình huấn luyện từ đầu.

Dữ liệu hiện chỉ gồm review của **một sản phẩm**. Chia train/validation/test theo review chỉ đánh giá trên các review khác của sản phẩm đó, chưa chứng minh hiệu quả với sản phẩm khác. Nhãn từ số sao có thể lệch với nội dung câu. Báo cáo không tự điền accuracy hay macro-F1 khi chưa có log đánh giá ứng với đúng checkpoint; chạy `python ai-service/scripts/eval_sentiment.py` để lấy số liệu có thể kiểm chứng.

## 4. Bằng chứng và demo

Repository có ảnh Swagger và response API trong [`docs/evidence/`](evidence/). Ảnh `02-202-ingest.png` mô tả mã phản hồi cũ; cần chụp lại ingest `200`. Test E2E vẫn bao gồm kiểm tra API danh sách review ở phạm vi kỹ thuật, ngoài luồng extension; các test khác kiểm tra đăng ký, ingest, phân quyền, Google OAuth và rate limit trên PostgreSQL/Redis. Workflow CI chạy lint, test và build. **Ảnh/test trong repo không xác nhận trạng thái phiên bản đang chạy**. Trước khi nộp, ghi commit SHA, ngày chạy và log test mới.

1. Chạy `docker compose up --build -d`, kiểm tra `docker compose ps` và `GET /readyz`; bảo đảm `ai-service` cùng `worker` hoạt động.
2. Đăng nhập tiện ích phân tích; trên trang Shopee bấm **Phân tích sản phẩm**. Backend lưu xong từng batch và trả `200`. Sau batch cuối, extension tạo job, nhận `202` và ID/Location để theo dõi; GET analysis đến khi `done` để xem phân bố cảm xúc.
3. Ở collector, chọn số sao và bấm **Thu thập review**; kiểm tra JSON mới trong `received/`. Luồng này không tạo review trong DB.
4. Mở Swagger `/docs`, Prometheus `/targets` (job `reviews-api`) và `/metrics`. Compose hiện chưa provision sẵn dashboard/datasource Grafana; nếu dùng Grafana cần thêm datasource `http://prometheus:9090`.

## 5. Việc cần làm và rủi ro

- Chạy lại lint, test, build và demo thật ở commit nộp bài; lưu log, ảnh hai tiện ích và trạng thái worker/AI. Chưa xác nhận kết quả chạy mới trong lượt rà soát này.
- Đo p95 bằng traffic thực; thử job thất bại, retry và lỗi Redis/AI service trước khi kết luận hiệu năng.
- Bổ sung sản phẩm đa dạng và đánh giá theo sản phẩm; cân nhắc nhãn thủ công để giảm sai lệch do nhãn từ số sao.
- Shopee có thể đổi API/cookie/field. `EXTENSION_ID` và `COLLECTOR_EXTENSION_ID` cần khớp hai tiện ích đã cài. Endpoint archive chỉ dành cho local: backend bind `127.0.0.1:8000` và kiểm tra Origin, không công khai ra Internet.

**Kế hoạch:** Tuần 14 kiểm chứng model và luồng hai tiện ích, đo hiệu năng, xử lý lỗi thật. Tuần 15 hoàn thiện minh chứng, tài liệu và demo. Chưa có thông tin phân công thành viên hoặc nhận xét giảng viên để ghi vào báo cáo.
