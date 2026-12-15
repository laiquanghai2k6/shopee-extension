# B. Requirement Compliance Matrix

Đối chiếu PDF SOA-report-T13.pdf mục A–E, ngày 01/12/2026, source `8bc6aa7`. “Đã hoàn thành” chỉ áp dụng phạm vi kiểm chứng nêu trong dòng; có source chưa đủ nghiệm thu chức năng. Bằng chứng mới nằm trong `docs/evidence/week13-audit/`.

| Tiêu chí | Chức năng / vị trí code | Trạng thái | Bằng chứng hiện có | Cần bổ sung |
| --- | --- | --- | --- | --- |
| A1: Tóm tắt góp ý tuần 12 | docs/week12-progress-report.md; brief | Chưa xác minh | Có tài liệu tuần 12 nhưng không có biên bản góp ý | Góp ý nguyên văn/ngày; phản hồi nhóm |
| A1: Sửa resource/endpoints/kiến trúc theo góp ý | Git 8154262, bb0219b; openapi.yaml | Hoàn thành một phần | Có thay đổi Git; không gắn được với góp ý | Mapping feedback → commit → ảnh hưởng scope |
| A1: Scope/kế hoạch/người phụ trách | brief:35–60; bảng phân công đính kèm | Hoàn thành một phần | Có scope/kế hoạch, chưa có họ tên xác nhận | Backlog và trách nhiệm từng thành viên |
| A2/B: Backend clone/configure/build | README; Dockerfile; package.json | Hoàn thành một phần | Local source, npm install và build exit 0 | Clone sạch + chạy full stack trên máy demo |
| A2/D: Backend chạy HTTP | main.ts:8–22 | Đã hoàn thành | runtime-probe: /livez 200, /docs-json 200 | Chưa bao gồm kết nối DB |
| A2/D: Kết nối PostgreSQL thật | db.ts:4–14; app.ts:15–17 | Chưa xác minh | Pool/query có code; readiness audit 503 | /readyz 200 và SQL SELECT/ghi/đọc trên DB cô lập |
| A2/B: Schema và quan hệ | schema.ts:3–44; drizzle/*.sql | Hoàn thành một phần | 5 bảng nghiệp vụ + bảng schema_migrations trong runner | Apply/reapply migration và kiểm tra schema thật |
| A2/B: Seed và dữ liệu mẫu | seed.ts:4–5 | Chưa xác minh | Có seed product/review; attempt exit1 thiếu DB | Chạy seed, SQL kiểm tra và lưu log |
| A2: CRUD chính | reviews.ts:44–90; analyses.ts:34–46 | Hoàn thành một phần | Có create/update qua upsert, read; chưa có delete | Demo C/U/R; giảng viên xác nhận delete có thuộc scope |
| A2/C/D: E2E ≥3 request + DB | auth.ts:42–58; reviews.ts:44–103; worker.ts:10–22 | Chưa xác minh | Có source và ảnh cũ 01–06 | Phiên live + SQL trước/sau + worker done |
| A2/D: Business validation | reviews.ts:15–21,65–82; auth.ts:16–19 | Hoàn thành một phần | UUID sai với token ký đúng trả 422; Zod code | Batch sai, khác product/shop, range sai trên full stack |
| A2/D: HTTP/error handling | platform.ts:30–40; controllers | Hoàn thành một phần | 401/422/503 thực tế, problem+json | Sửa title503; test lỗi body parser, lỗi DB/queue |
| A2: Phân chia trách nhiệm | app.ts:21; controller/service files | Hoàn thành một phần | Một module; ReviewsService; controller Drizzle trực tiếp | Đánh giá tính phù hợp; không khai có repository layer riêng |
| A3: Authentication và lý do chọn | auth.ts:12–34; extension/background.ts:12–24 | Hoàn thành một phần | JWT chữ ký/exp/issuer/kind rejection được thử; thiết kế Bearer | Login/register thật với users PostgreSQL |
| A3/D: Authorization | analyses.ts:37–41 | Chưa xác minh | Owner check, E2E source và ảnh403 | Hai tài khoản thật, owner200/non-owner403 |
| A3: Request thiếu xác thực | JwtGuard auth.ts:24–34 | Đã hoàn thành | runtime-probe thiếu token và token sai →401 | Lưu ảnh Swagger phiên live nếu cần |
| A3: Bảo vệ secret | .gitignore; main.ts:9; CI | Hoàn thành một phần | Regex HEAD/8 commits không có mẫu key; .env không tracked | Che JWT/password ảnh01; review secret mẫu, không coi scan là chứng nhận |
| A4/B: Test tương đương Postman | backend/test/core.test.ts:4; api.e2e.test.ts:26–91 | Hoàn thành một phần | 1 unit đạt; 6 integration case tồn tại | Chạy cả suite với PostgreSQL/Redis |
| A4: Happy/negative paths | api.e2e.test.ts | Hoàn thành một phần | Source có login/ingest/403/422/429; HTTP negative JWT đã chạy | Bằng chứng happy DB và worker done |
| A4/B: OpenAPI khớp implementation | docs/openapi.yaml; main.ts:17–18; swagger-runtime.json | Hoàn thành một phần | 10 path/method/success code khớp | Swagger thiếu response schemas/error/constraints/headers |
| A4/D: Backlog/issue/PR/commit | git-history.log; CODEOWNERS | Hoàn thành một phần | 8 commit, local branches, merge #1/#3 | Issue/CI remote, phân công và thành viên xác nhận |
| B: Khoảng 60–70% MVP | brief use cases/MVP | Chưa xác minh | Có scope, thiếu backlog với tiêu chí nghiệm thu | Không gán %; lập denominator và DoD |
| B/E: Slide 5–7 trang, ưu tiên demo | week13-slides.md (7 slide) | Đã hoàn thành | Nội dung slide, sơ đồ, speaker notes | Xuất file trình chiếu nếu lớp yêu cầu; rehearsal live |
| C: Swagger/Postman live, không JSON dựng sẵn | week13-demo-macos.md; demo script | Chưa xác minh | Kịch bản có curl + Swagger và SQL | Thực thi trên môi trường full stack; không dùng response dự kiến làm log |
| E: Báo cáo 1–2 trang | week13-report.md; output/pdf/bao-cao-tuan-13.pdf | Đã hoàn thành | PDF 2 trang được render kiểm tra | Điền nhóm/lớp/họ tên trước nộp |
| E: Repo URL, API, report, slide, evidence | week13-deliverables.md; evidence checklist | Hoàn thành một phần | Bộ hồ sơ và URL repo có sẵn | URL Swagger máy trình bày + log DB/E2E + evidence đóng góp |

Điều kiện nghiệm thu D chưa đủ: source tồn tại và build thành công không thay thế demo DB, kiểm soát quyền sở hữu trên DB thật, toàn bộ test và bằng chứng đóng góp.
