# Hướng dẫn Tích hợp API & Developer Experience (API as a Product)

Tài liệu này dành cho developer muốn tích hợp với **Shopee Review Analyzer API** (`/api/v1`), bao gồm giá trị sản phẩm, chỉ số chất lượng (SLO/KPI), hướng dẫn quickstart, xác thực, ví dụ request/response, một workflow tích hợp hoàn chỉnh và định hướng phát triển.

- **Base URL (Local):** `http://localhost:8000/api/v1`
- **Tài liệu tương tác (Swagger UI):** `http://localhost:8000/docs`
- **Đặc tả OpenAPI 3.0:** [docs/openapi.yaml](openapi.yaml)
- **Postman Collection:** [docs/postman/Shopee-Review-Analyzer.postman_collection.json](postman/Shopee-Review-Analyzer.postman_collection.json)

---

## 1. Giá trị cho API Consumers, Use Cases & Chỉ số Thành công

### 1.1. Giá trị sản phẩm & Đối tượng sử dụng
| Nhóm Consumer | Nhu cầu thực tế | Giá trị API mang lại |
| --- | --- | --- |
| **Chrome Extension (Người mua hàng)** | Cần đánh giá nhanh sản phẩm Shopee có hàng trăm–nghìn bình luận mà không đọc thủ công từng câu. | Tự động hóa toàn bộ quy trình: lưu review khử trùng lặp, tổng hợp cảm xúc theo 5 khía cạnh, cảnh báo review đáng ngờ và hỏi đáp có dẫn chứng. |
| **Ứng dụng / Dashboard đối tác** | Cần API chuẩn hóa để theo dõi chất lượng sản phẩm, phân tích phản hồi khách hàng theo thời gian. | Hợp đồng OpenAPI rõ ràng, hỗ trợ cursor pagination, sparse fields, cache `ETag`, xử lý AI bất đồng bộ không làm nghẽn client. |
| **Hệ thống dữ liệu & Vận hành** | Cần theo dõi độ ổn định dịch vụ và thu thập tập dữ liệu huấn luyện model. | Cung cấp `/livez`, `/readyz`, `/metrics` (RED) và luồng thu thập tách riêng (`collector/`). |

### 1.2. Chỉ số đánh giá thành công (SLOs / KPIs)
| Chỉ số | Mục tiêu (SLO) | Kết quả đo hiện tại |
| --- | --- | --- |
| **Độ trễ API CRUD (`p95`)** | `< 100 ms` (cảnh báo khi `> 1s` liên tục 5 phút) | **`22 ms`** (k6 load test 5 VUs, 2.5 phút) |
| **Độ trễ trung vị (`p50`)** | `< 50 ms` | **`11 ms`** |
| **Tỷ lệ lỗi HTTP 5xx (Error Rate)** | `< 0.5%` | **`0.00%`** (`1.812/1.812` checks pass) |
| **Độ tin cậy câu trả lời Chat** | Chỉ trích dẫn mã review thuộc đúng snapshot, từ chối khi thiếu dữ liệu | **25/25** AI unit tests pass (`abstain` + kiểm soát trích dẫn) |
| **Bảo mật phụ thuộc production** | `0` lỗ hổng High/Critical | **`0`** cảnh báo production (`npm audit`) |

---

## 2. Quickstart Guide (5 phút)

### Bước 1: Kiểm tra server sẵn sàng
```bash
curl -s http://localhost:8000/readyz
# {"status":"ok"}
```

### Bước 2: Xác thực (Authentication)
API sử dụng **Bearer JWT (HS256)** có thời hạn **1 giờ**:
- **Với ứng dụng web / script / Postman:** Gọi `POST /api/v1/auth/register` (hoặc `/login`) bằng email và mật khẩu (≥ 8 ký tự).
- **Với Chrome Extension có Google OAuth:** Gửi Google `access_token` lên `POST /api/v1/auth/google`.

```bash
curl -s -X POST http://localhost:8000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"dev@example.com","password":"password123"}'
```

**Response (`201 Created`):**
```json
{
  "user": {
    "id": "29994d02-5a08-458f-91f8-1c2bd9aff02b",
    "email": "dev@example.com"
  },
  "access_token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
}
```

Mọi request tới endpoint cần bảo vệ phải đính kèm:
```http
Authorization: Bearer <access_token>
```

### Bước 3: Đẩy lô đánh giá (`POST /api/v1/reviews/ingest`)
- Mỗi request nhận **1–50 reviews** thuộc **cùng một sản phẩm** (`shop_id` và `item_id` giống nhau).
- Nên gửi kèm header `Idempotency-Key` (chuỗi 1–128 ký tự gồm chữ/số/`_`/`-`) để an toàn khi retry.

```bash
curl -s -X POST http://localhost:8000/api/v1/reviews/ingest \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: ingest-67890-batch-1" \
  -d '{
    "reviews": [{
      "shop_id": "12345",
      "item_id": "67890",
      "rating_id": "987654321",
      "rating_star": 5,
      "comment": "Đóng gói cẩn thận, hàng đúng mô tả",
      "author_username": "buyer01",
      "ctime": 1700000000,
      "has_media": false,
      "like_count": 2,
      "variation": "Size L"
    }]
  }'
```

**Response (`202 Accepted`):**
```json
{ "accepted": 1, "duplicated": 0 }
```

### Bước 4: Truy vấn review & Cache `ETag`
```bash
curl -i "http://localhost:8000/api/v1/products/67890/reviews?limit=5&rating_star=5&fields=rating_id,rating_star,comment" \
  -H "Authorization: Bearer $TOKEN"
```

- Lần sau gửi kèm `If-None-Match: <ETag>` sẽ nhận `304 Not Modified` nếu dữ liệu không đổi.
- Dùng `next_cursor` trả về để sang trang kế tiếp (`?cursor=<next_cursor>`).

### Bước 5: Tạo job phân tích & Hỏi đáp trên review
```bash
# 1. Tạo job phân tích bất đồng bộ (202 Accepted + header Location)
curl -i -X POST http://localhost:8000/api/v1/products/67890/analyses \
  -H "Authorization: Bearer $TOKEN" \
  -H "Idempotency-Key: analyse-67890-1"

# 2. Poll trạng thái cho đến khi status = "done" (chỉ chủ sở hữu mới xem được)
curl -s "http://localhost:8000/api/v1/analyses/$ANALYSIS_ID" \
  -H "Authorization: Bearer $TOKEN"

# 3. Đặt câu hỏi trên đúng tập review đã phân tích
curl -s -X POST "http://localhost:8000/api/v1/analyses/$ANALYSIS_ID/chat" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"question":"Khách nhận xét thế nào về đóng gói?"}'
```

### Định dạng lỗi chuẩn (RFC 9457)
Mọi mã lỗi (`400`, `401`, `403`, `404`, `409`, `422`, `429`, `503`) đều trả `Content-Type: application/problem+json`:
```json
{
  "type": "about:blank",
  "title": "Too Many Requests",
  "status": 429,
  "detail": "Rate limit exceeded",
  "instance": "/api/v1/auth/login",
  "request_id": "69286ea5-1e6e-446b-9cc6-883ee31bb11e"
}
```

---

## 3. Workflow Tích hợp Hoàn chỉnh (Node.js / JavaScript)

Ví dụ tối giản minh họa một client tích hợp trọn luồng 5 bước (bao gồm `Idempotency-Key`, polling trạng thái job và gọi Review Chat):

```js
const BASE = 'http://localhost:8000/api/v1';

async function runWorkflow() {
  // 1. Đăng nhập lấy JWT
  const auth = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'dev@example.com', password: 'password123' }),
  }).then(r => r.json());
  const headers = {
    Authorization: `Bearer ${auth.access_token}`,
    'Content-Type': 'application/json',
  };

  // 2. Đẩy batch review kèm Idempotency-Key
  await fetch(`${BASE}/reviews/ingest`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': `batch-${Date.now()}` },
    body: JSON.stringify({
      reviews: [{
        shop_id: '12345', item_id: '67890', rating_id: '987654321',
        rating_star: 5, comment: 'Đóng gói chắc chắn, giao nhanh',
        author_username: 'buyer01', ctime: 1700000000,
        has_media: false, like_count: 1, variation: null,
      }],
    }),
  });

  // 3. Khởi tạo phân tích bất đồng bộ (202 Accepted)
  const job = await fetch(`${BASE}/products/67890/analyses`, {
    method: 'POST',
    headers: { ...headers, 'Idempotency-Key': `job-${Date.now()}` },
  }).then(r => r.json());

  // 4. Poll đến khi trạng thái là done hoặc failed
  let detail;
  do {
    await new Promise(r => setTimeout(r, 2000));
    detail = await fetch(`${BASE}/analyses/${job.id}`, { headers }).then(r => r.json());
  } while (detail.status === 'queued' || detail.status === 'running');

  console.log('Analysis result:', detail.status, detail.result);

  // 5. Hỏi đáp trên mẫu đã phân tích
  if (detail.status === 'done') {
    const chat = await fetch(`${BASE}/analyses/${job.id}/chat`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ question: 'Đóng gói có chắc không?' }),
    }).then(r => r.json());
    console.log('Chat answer:', chat);
  }
}

runWorkflow();
```

**Lưu ý khi tích hợp thực tế:**
- Khi gặp `429 Too Many Requests`, đọc header `Retry-After` (giây) để chờ trước khi gửi lại.
- Khi gặp `401 Unauthorized` sau 1 giờ, thực hiện đăng nhập lại để lấy JWT mới.

---

## 4. Định hướng Phát triển Tiếp theo & Mô hình Cung cấp Dịch vụ

### 4.1. Lộ trình nâng cấp sản phẩm
1. **Xác thực & Phiên dài hạn:** Bổ sung Refresh Token (cho Extension) và API Key riêng theo từng ứng dụng đối tác (kèm header chuẩn `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`).
2. **Webhook & Lịch sử phân tích:** Hỗ trợ đăng ký Webhook callback khi job AI hoàn tất (giảm polling) và endpoint `GET /api/v1/analyses` cho phép người dùng xem lại / so sánh nhiều sản phẩm đã phân tích.
3. **Mở rộng quy mô (Scaling):** Triển khai nhiều replica `backend` sau Load Balancer, tách PostgreSQL read replica và chạy `ai-service` trên GPU worker để giảm thời gian suy luận với sản phẩm trên 1.000 review.

### 4.2. Đề xuất mô hình cung cấp dịch vụ (khi mở thành Public API)
| Gói dịch vụ | Đối tượng | Hạn mức & Tính năng |
| --- | --- | --- |
| **Free (Cá nhân)** | Người mua hàng dùng Chrome Extension | Tối đa 20 lượt phân tích/ngày, mẫu tối đa 500 review/lượt, rate limit chuẩn (`60 ingest/phút`). |
| **Pro (Chủ shop / Phân tích thị trường)** | Người bán & công cụ thương mại điện tử | Hạn mức phân tích cao hơn, truy cập API bằng API Key riêng, xuất báo cáo CSV/PDF, ưu tiên hàng đợi AI GPU. |
| **Enterprise** | Nền tảng so sánh giá / đối tác tích hợp | SLA cam kết (`p95 < 100ms`, uptime `99.9%`), webhook realtime, triển khai mô hình tùy chỉnh theo ngành hàng. |
