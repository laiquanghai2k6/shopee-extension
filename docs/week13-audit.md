# A. Source Code Audit Report

Ngày kiểm toán: 01/12/2026 (Asia/Ho_Chi_Minh). Source baseline: `8bc6aa7c00922fc0e4f7437e6a486b40ff0ba73d`, nhánh `main`. Repository: https://github.com/laiquanghai2k6/shopee-extension.

## Phạm vi và cách kết luận

PDF `SOA-report-T13.pdf`, mục A–E, quy định tiêu chí; mã nguồn và thực thi quyết định trạng thái kỹ thuật. Đã đọc source backend, extension, legacy, cấu hình, SQL, test, OpenAPI, tài liệu tuần 12 và lịch sử Git. Source nằm sẵn trong workspace, không có archive hiện tại cần giải nén. Không sửa kiến trúc hoặc source ứng dụng. Dependency được cài để kiểm tra; các sản phẩm build nằm trong thư mục ignored.

Phân biệt: **có code** = tồn tại implementation; **đã chạy** = có log thực thi trong lần kiểm toán; **đã kiểm thử** = có assertion/kết quả cho tình huống xác định. Ảnh lưu sẵn là minh chứng lịch sử cần đối chiếu, không thay cho phiên demo trực tiếp. Kiểm tra HTTP hiện tại chạy trên API tạm cổng 18013, không có DB/Redis audit; không dùng hay thay đổi database có sẵn trên máy.

## Bản đồ source thực tế

```text
backend/
  src/app.ts         AppModule duy nhất; controller hệ thống
  src/main.ts        bootstrap, Helmet, JSON, CORS, Swagger
  src/auth.ts        auth controller, JWT guard, Zod parse
  src/reviews.ts     controller + ReviewsService, truy vấn Drizzle, queue producer
  src/analyses.ts    analysis controller, AiClient/MockAiClient/HttpAiClient
  src/worker.ts      BullMQ worker, cập nhật trạng thái kết quả
  src/db.ts          PostgreSQL Pool + Drizzle
  src/schema.ts      users/products/reviews/analyses/idempotency_keys
  src/migrate.ts     SQL runner có transaction + advisory lock
  src/seed.ts        sản phẩm 67890, review 1000001
  src/platform.ts    Redis, rate limit, problem filter, metrics, deprecation
  drizzle/           0000_init.sql; 0001_google_accounts.sql
  test/              core.test.ts; api.e2e.test.ts
extension/
  src/page.ts        MAIN-world XHR lấy ratings từ Shopee
  src/content.ts     nút lấy review, bridge window → runtime
  src/normalize.ts   chuẩn hóa, giới hạn trường, chống trùng đầu vào
  src/background.ts  JWT/storage, batch, retry, auth, tạo/get analysis
  src/popup.ts       tài khoản, trạng thái gửi, polling kết quả
  build.mjs          Vite IIFE, manifest host permissions/OAuth
legacy/              Python /collect ghi JSON; không phải backend tuần 13
docs/                OpenAPI, brief/progress tuần 12, báo cáo và minh chứng
observability/       scrape và alert Prometheus
docker-compose.yml   postgres, redis, backend, worker, prometheus, grafana
.github/             CI và CODEOWNERS
```

Backend không có các feature module/repository class riêng: một `AppModule`, controller/service và Drizzle query trực tiếp (`app.ts:21`, `reviews.ts:43`, `analyses.ts:34`). Có phân tách trách nhiệm ở cấp file; không mô tả dự án như microservices đầy đủ. Worker là tiến trình riêng, PostgreSQL và Redis là dịch vụ phụ thuộc.

```mermaid
flowchart LR
  S[Trang Shopee / MAIN XHR] --> C[Content bridge]
  C --> B[Extension service worker / JWT / batch]
  P[Popup / auth / polling] --> B
  B --> A[NestJS controllers / guard / service]
  A --> D[(PostgreSQL / Drizzle)]
  A --> Q[(Redis / BullMQ)]
  Q --> W[Worker / AiClient]
  W --> D
  M[Prometheus] --> A
  G[Grafana / cần cấu hình data source] --> M
```

## Database, CRUD và giao dịch

- `schema.ts:3–44`: users có email unique, password hash nullable sau migration Google; products unique item_id; reviews unique rating_id, FK product_id và index (product_id, ctime, id); analyses có FK product_id/owner_id; idempotency unique theo (owner_id,key).
- `migrate.ts:5–19`: chạy hai SQL theo danh sách cố định trong transaction, giữ `schema_migrations` và khóa advisory. `0001_google_accounts.sql:1–2` khớp schema password nullable/google_sub. Chưa xác minh apply/reapply trên PostgreSQL audit; lệnh thử trên cổng DB trống thất bại kết nối, không phải chứng minh migration lỗi SQL.
- `seed.ts:4–5`: upsert tên sản phẩm 67890 và insert review 1000001 nếu chưa có. Đây là dữ liệu demo tự tạo; không gọi là review thật lấy từ Shopee.
- `reviews.ts:44–60`: ingest tạo product nếu thiếu, kiểm tra shop, upsert review và đếm accepted/duplicated; transaction với idempotency TTL 24h. Review đã có có thể được cập nhật qua ingest. Không có PUT/PATCH/DELETE route riêng; không có chức năng xóa review trong API hiện tại.
- `reviews.ts:63–90`: cursor theo thời gian + UUID; limit thực tế 1–100 (default 20), filter rating/media, sort và fields. README ghi “20–100” chưa chính xác.
- `reviews.ts:93–103`: insert analysis trong PostgreSQL rồi enqueue Redis ngoài transaction. Queue jobId chống tạo job lặp khi replay; có khoảng trống DB đã commit nhưng enqueue thất bại. Chưa có outbox/reconciliation được xác nhận.

```mermaid
erDiagram
  USERS ||--o{ ANALYSES : owns
  PRODUCTS ||--o{ REVIEWS : contains
  PRODUCTS ||--o{ ANALYSES : analysed
  USERS ||--o{ IDEMPOTENCY_KEYS : scopes
```

## Authentication và authorization

`auth.ts:12–34`: Zod strict email/password; bcrypt cost 12 tại `:46`; JWT HS256 có sub, exp, iss và kind=account, hạn 1 giờ. Guard giới hạn HS256, kiểm tra issuer, chữ ký/hạn bằng jwt.verify, rồi kiểm tra kiểu claims và kind. JWT phù hợp với Bearer request từ service worker không cần server session; đánh giá này là giải thích kiến trúc từ code, không phải phát biểu của tác giả.

`analyses.ts:30–41`: guard chạy trước handler; load analysis và so ownerId với req.userId, khác thì 403. Quyền này dành cho analysis; review list chỉ yêu cầu tài khoản hợp lệ, không có ownership theo review. Không có hệ thống role admin/moderator. Guard không tra DB xem tài khoản còn tồn tại; chưa có thu hồi JWT/refresh token.

`auth.ts:60–103`: Google access token được kiểm tra qua tokeninfo/userinfo, audience/client ID, expiry, openid scope, verified email và sub; không tự gộp tài khoản cùng email. Test Google mock fetch (`api.e2e.test.ts:67`), không chứng minh OAuth Google thật. Extension chỉ đọc exp để điều khiển UI, không thay thế kiểm tra chữ ký trên backend (`background.ts:5–24`).

**Kết quả HTTP hiện tại:** thiếu token, token sai chữ ký, hết hạn, sai issuer và kind khách đều bị từ chối 401. Token ký đúng với cấu hình audit đi qua guard tới validation UUID và nhận 422, không truy vấn DB. Chưa kiểm chứng 403 giữa hai tài khoản trên DB audit. Xem `evidence/week13-audit/runtime-probe.json`; không lưu token audit.

## Queue, AI và extension

`worker.ts:9–22`: mặc định MockAiClient; HttpAiClient chỉ được chọn khi có cả AI_SERVICE_URL và AI_SERVICE_TOKEN. Worker đọc tối đa 500 review, không ORDER BY, concurrency 3; retry được producer đặt attempts=3/exponential. `analyses.ts:15–18`: sentiment dựa trung bình sao; fake_score=0; evidence lấy tối đa 5 ID. Unit test xác nhận đúng contract mock, không đo chất lượng AI.

**Thiếu wiring:** Compose worker `docker-compose.yml:48–54` chưa truyền AI_SERVICE_URL/TOKEN, nên thêm hai biến vào `.env` đơn thuần chưa bật HttpAiClient theo hướng dẫn README. Đây là phát hiện cấu hình, chưa chỉnh source. Popup `popup.ts:67` luôn mô tả mô phỏng, chưa phản ánh chế độ AI thực.

`page.ts:16–38` mặc định lấy tối đa 200 review, batch 50 qua API Shopee và bridge origin; `normalize.ts:3–16` lọc ID/rating, ctime, cắt chuỗi. `background.ts:29–38` retry batch tối đa 4 lần, cùng idempotency key; `:58–65` kiểm tra sender, gửi từng batch. Popup poll 3 giây (`popup.ts:162`). Build/lint extension đã đạt; chưa mở Chrome và lấy review thật trong lần audit. MAIN-world message không tự chứng minh dữ liệu do Shopee cung cấp; cần minh chứng phiên thu thập.

## Error handling và quan sát

`platform.ts:30–40` dùng application/problem+json, che chi tiết exception 500; telemetry có request_id, version header và RED metrics. Thử hiện tại `/readyz` trả HTTP 503 khi DB/Redis audit không sẵn sàng, nhưng title là “Internal Server Error”: thiếu mapping 503 trong bảng title. Không kết luận readiness=200 khi chỉ `/livez`=200.

`main.ts:12–15` JSON limit 512KB, Helmet, CORS theo extension ID. Chưa kiểm thử lỗi JSON/body limit qua đúng bootstrap; E2E khởi tạo AppModule trực tiếp nên không bao phủ các middleware này. Prometheus có scrape + p95 alert (`observability/`); Grafana có container nhưng chưa có provisioning dashboard/data source trong repo. Không có số đo p95 thực thi.

## Đối chiếu contract và Swagger thực tế

Đã lấy `/docs-json` từ API chạy thật. 10 operation trong static OpenAPI và Swagger runtime khớp method/path và mã thành công chính. Không có cơ sở kết luận request/response/error schemas đồng bộ hoàn toàn.

| Nội dung | Bằng chứng | Kết luận / việc cần làm |
| --- | --- | --- |
| Paths, verbs, success status | static openapi + `swagger-runtime.json` | 10/10 operation khớp theo kiểm tra cấu trúc |
| Response schemas | Swagger runtime response không có content schema | Bổ sung ApiResponse DTO/schema; static đã mô tả chi tiết hơn |
| Error responses | Swagger runtime chỉ có success; static có 4xx/503 | Bổ sung lỗi theo từng route, đối chiếu response thực |
| Strict và validation | `reviews.ts:15–21`, `auth.ts:12`; Swagger ApiBody thủ công | Swagger thiếu additionalProperties:false và nhiều constraint/minItems/pattern |
| Headers | static có Idempotency-Key, If-None-Match, Location/ETag | Swagger chưa mô tả đầy đủ headers theo implementation |
| Mô tả idempotency chung | `openapi.yaml:12` so với handlers | Chỉ ingest và create analysis hỗ trợ; auth POST không xử lý key |
| UUID/path/query | runtime params có schema tối giản | Bổ sung format/pattern/range/enum; cần semantic contract tests |
| Lỗi dependency | `/readyz` 503 thực tế | Sửa title mapping 503; tránh mô tả tất cả lỗi 5xx giống nhau |

Kết quả so sánh machine-readable: `evidence/week13-audit/contract-comparison.json`. Không tự sửa contract hay decorator trong đợt audit này.

## Test artifacts và kết quả thực thi

| Kiểm tra | Kết quả lần này | Giới hạn |
| --- | --- | --- |
| Backend `npm run lint` / `npm run build` | Đạt, exit 0 | Chỉ typecheck/compile src; tsconfig không include test |
| Extension lint/build | Đạt, exit 0 | Không chứng minh Chrome chạy hay truy cập Shopee |
| `npm test -- test/core.test.ts` | 1 test đạt | Chỉ MockAiClient; không phải toàn bộ test suite |
| HTTP /livez; /docs-json; /metrics | 200 | API tạm hoạt động, không có DB audit |
| JWT negative cases; UUID validation | 401 và 422 đúng tình huống | Không kiểm thử login/password trên DB |
| /readyz khi thiếu dependency | 503 | Không xác nhận kết nối DB thành công |
| Migration/seed thử cổng DB audit trống | Thất bại kết nối, exit 1 | Chưa chạy được SQL/seed thật |
| E2E PostgreSQL/Redis | Chưa chạy | Docker daemon không hoạt động; không có DB audit cô lập |
| Compose config --quiet | Đạt với placeholder env | Chỉ xác nhận cấu hình Compose hợp lệ, chưa có container running |
| Coverage, Postman, fault/load tests | Không tìm thấy coverage report/Postman; chưa thực thi fault/load | Không đưa ra phần trăm coverage hoặc p95 |

`api.e2e.test.ts` có 6 test case tích hợp: đăng ký/login, ingest/pagination/validation, analysis ownership, guest token, Google mock, login rate limit. Test tạo job và đọc status nhưng **không chờ worker done**, nên chưa chứng minh queue-worker end-to-end. Các test phụ thuộc token/itemId thiết lập ở case trước; chưa kiểm chứng độ ổn định khi chạy lại. Chưa có test tự động cho replay/conflict idempotency, worker done/retry, ETag, DB migration/seed, extension UI hoặc AI HTTP thực.

Npm trong sandbox ban đầu lỗi DNS/handler. Sau quyền mạng, cài dependency thành công với Node 24.22.3; các kết quả cuối là log có hậu tố network và log lint/build/unit. Backend không có package-lock trong source nên phiên dependency này chưa được pin vào repository. Docker.app thiếu executable (kLSNoExecutableErr), socket daemon không tồn tại. GitHub CLI có token không hợp lệ; không truy vấn được trạng thái CI/issues/PR từ remote. Không cài lại Docker hoặc thay credential của người dùng.

## Bảo mật bằng chứng và lịch sử Git

Không có .env thực được Git theo dõi. Regex trên tracked text HEAD và 8 commit không phát hiện các mẫu private key/GitHub token/Google key/AWS key đã cấu hình; không chứng minh tuyệt đối không có secret. Các mật khẩu DB fallback và JWT test trong CI là cấu hình mẫu/test; không dùng cho môi trường thật. **Ảnh `01-201-register.png` chứa JWT và password demo đọc được**, cần tạo bản che thông tin khi chia sẻ; ảnh gốc được giữ nguyên. Không coi kết quả regex text là kiểm tra ảnh thành công.

## Git, đóng góp và tài liệu còn thiếu

| Tác giả Git đúng metadata | Commit / thay đổi quan sát được | Phạm vi xác nhận |
| --- | --- | --- |
| laiquanghai2k6 | `2703785` first commit; `bb0219b` sửa platform.ts/reviews.ts và bỏ source zip | Xác nhận metadata và file; initial import không chứng minh một người tự viết toàn bộ |
| Lại Quang Hải | `261c962` CODEOWNERS; `6d96558` merge #1; `8bc6aa7` merge #3 | Chỉ xác nhận author/merge metadata, không tự gộp với alias khác |
| BangDo | `8154262` thêm OpenAPI; `4c754f3` thêm project brief/progress/ảnh | Không suy ra họ tên pháp lý hoặc tự gán tác giả thực thi ảnh |
| laiquanghai2k6 (nhánh remote khác) | `e6e93e6` expose postgres port | Commit không nằm trong ancestry main hiện tại; không coi port đã có trên main |

Nhánh quan sát: main, origin/main, origin/W12, origin/fix/github-action, origin/chores/expose-postgres-port (remote refs lưu tại máy, chưa fetch). Merge message chứng minh có tham chiếu PR #1/#3; không chứng minh trạng thái review/CI trên GitHub hôm nay. Không có dữ liệu issue/backlog nghiệm thu. `week12-progress-report.md` trỏ tới `week12-design.md`, `week12-slides.md` nhưng hai file không có trong tracked tree/lịch sử đã kiểm tra. Chưa có góp ý giảng viên tuần 12 hoặc danh sách thành viên chính thức.

## Kết luận kiểm toán

Có nền implementation đủ để chuẩn bị demo; build/lint và unit mock đã đạt, API process/negative JWT đã được thử. Chưa nghiệm thu mốc tuần 13 do chưa chứng minh ghi/đọc PostgreSQL, migration/seed và worker done trong môi trường audit, chưa có E2E logs và đóng góp cá nhân được nhóm xác nhận. Không tính % MVP khi thiếu backlog/định nghĩa hoàn tất. Ưu tiên kế tiếp: phục hồi môi trường Docker audit, chạy demo/test có DB, hoàn thiện Swagger, sửa minh chứng 422 và che token; giữ việc sửa source thành hạng mục đề xuất riêng.
