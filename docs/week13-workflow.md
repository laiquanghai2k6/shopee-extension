# C. End-to-End Demo Workflow

Chọn nghiệp vụ: tài khoản gửi đánh giá, đọc dữ liệu đã lưu, yêu cầu phân tích và đọc kết quả. Tối thiểu để chứng minh 3 API liên quan: register → ingest → list. Phần mở rộng chính để demo giá trị hệ thống: create analysis → poll done. Tất cả kết quả happy path dưới đây là **dự kiến từ implementation**, chưa phải response ghi nhận trên PostgreSQL audit. Dữ liệu tạo qua script là dữ liệu demo, phải thay bằng review Shopee đã thu thập nếu muốn chứng minh nguồn dữ liệu thực.

```mermaid
sequenceDiagram
  actor U as Người dùng / Swagger
  participant A as NestJS API
  participant D as PostgreSQL
  participant Q as Redis/BullMQ
  participant W as Worker MockAiClient
  U->>A: POST /auth/register
  A->>D: INSERT users (bcrypt)
  A-->>U: 201 user + JWT
  U->>A: POST /reviews/ingest + JWT
  A->>D: transaction: product + reviews + idempotency
  A-->>U: 202 accepted/duplicated
  U->>A: GET /products/{itemId}/reviews
  A->>D: SELECT product + reviews
  A-->>U: 200 data/next_cursor
  U->>A: POST /products/{itemId}/analyses
  A->>D: INSERT analyses queued
  A->>Q: enqueue analysisId
  A-->>U: 202 + Location
  Q->>W: job
  W->>D: SELECT reviews; UPDATE running/done + result
  U->>A: GET /analyses/{id} + owner JWT
  A->>D: SELECT + owner check
  A-->>U: 200 status/result
  U->>A: GET analysis + other-user JWT
  A-->>U: 403 Forbidden
```

Prefix toàn bộ nghiệp vụ: `/api/v1`. `ITEM_ID`, `RATING_ID`, `ANALYSIS_ID` là giá trị thực của lần demo, không hard-code UUID giả.

| Bước | Method / endpoint | Input | Response dự kiến từ code | Bảng tác động | Xác minh lần audit |
| --- | --- | --- | --- | --- | --- |
| 0 | GET /readyz | Không body | 200 status ok khi DB+Redis sẵn sàng | SELECT1 + Redis PING | Đã quan sát 503 khi dependency audit thiếu; chưa có 200 |
| 1 | POST /auth/register | email mới, password 8–128 ký tự | 201 user{id,email}, access_token | users INSERT; Redis rate | Chưa chạy DB; ảnh01 lịch sử |
| 1b | POST /auth/login | email/password vừa tạo | 200 user + access_token | users SELECT; Redis rate | Chưa chạy DB; có test source |
| 2 | POST /reviews/ingest | reviews 1–50, cùng shop/item, JWT, Idempotency-Key | 202 accepted/duplicated | products/reviews UPSERT, idempotency_keys | Chưa chạy DB; ảnh02 có duplicated=1 |
| 3 | GET /products/{ITEM_ID}/reviews?limit=1 | JWT | 200 data, next_cursor; ETag | products/reviews SELECT | Chưa chạy DB; thiếu/sai JWT đã thử401 |
| 4 | POST /products/{ITEM_ID}/analyses | JWT, key mới, không body | 202 id,status=queued; Location | analyses INSERT; idempotency_keys; BullMQ | Chưa chạy DB/queue; ảnh05 lịch sử |
| 5 | GET /analyses/{ANALYSIS_ID} | Owner JWT, không body | 200 id,status,result (null nếu chưa done) | analyses SELECT; worker đọc reviews/cập nhật analyses | Chưa chạy worker; ảnh06 done lịch sử |
| 6 | GET analysis | Token tài khoản thứ hai | 403 problem+json | analyses SELECT, so owner | Chưa chạy DB; ảnh09 lịch sử |
| 7 | GET reviews không JWT | Không Authorization | 401 problem+json | Không tới DB | Đã thử thật401 |
| 8 | POST ingest payload sai | JWT; rating_star=6 | 422 khi chưa chạm rate limit | Redis rate trước validation; không ghi DB | Chưa chạy full stack; ảnh12 không hợp lệ làm bằng chứng422 |

Request register/login mẫu (chỉ input minh họa, không phải credential thật):

```json
{"email":"demo-<unique>@example.com","password":"<mat-khau-demo-du-8-ky-tu>"}
```

Request ingest đầy đủ theo `reviews.ts:15–21`:

```json
{"reviews":[{"shop_id":"12345","item_id":"<ITEM_ID-so-1-40-ky-tu>","rating_id":"<RATING_ID-so-1-40-ky-tu>","rating_star":5,"comment":"Đóng gói tốt - dữ liệu demo","author_username":"demo-buyer","ctime":1796140000,"has_media":false,"like_count":0,"variation":null}]}
```

Thay placeholder bằng chuỗi số trước khi gửi; script macOS tự tạo đúng kiểu. Response lần ingest đầu dự kiến accepted=1/duplicated=0 nếu rating mới; gửi lại với **cùng key/cùng payload** trả lại response đã lưu; muốn kiểm tra upsert/duplicate hãy dùng **key mới** với cùng rating_id. Ảnh accepted=0 không chứng minh thêm mới.

Nếu chỉ có một review của sản phẩm mới, GET dự kiến trả đúng review và next_cursor=null; so RATING_ID với SELECT SQL. Analysis mock của một review5 sao dự kiến sentiment=positive, fake_score=0, evidence có ID đó; đây là dự đoán từ thuật toán mock, không phải đánh giá AI thực. POST202 chỉ chứng minh đã nhận job; cần worker done và result trong SQL để chứng minh xử lý nền.

Chuẩn bị/chạy bằng `week13-demo-macos.md` và `demo-week13-macos.sh`. Kịch bản có SQL trước/sau, snapshot result, request401/403/422 và kiểm tra status thay vì in response dựng sẵn. Chuỗi nghiệp vụ PostgreSQL đầy đủ **chưa được nghiệm thu** trong lần audit này.
