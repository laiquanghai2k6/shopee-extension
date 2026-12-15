# G. Bằng chứng, phân công và checklist trước nộp

## Bằng chứng mới trong lần audit 01/12/2026

| Tệp trong evidence/week13-audit/ | Điều chứng minh | Không chứng minh |
| --- | --- | --- |
| backend-lint.log, backend-build.log | Typecheck/compile đạt | Database hoặc full runtime |
| extension-lint.log, extension-build.log | Extension build đạt | Chrome/XHR Shopee thực |
| backend-unit.log | 1/1 MockAiClient unit pass | Cả suite, AI thật hoặc worker done |
| runtime-probe.json, api-process.log | API HTTP sống; JWT negatives; UUID422; dependency503 | Happy DB/owner403 thành công |
| swagger-runtime.json, contract-comparison.json | Swagger thực và so sánh static | Schema API hoàn toàn tương thích |
| compose-config.log | Compose syntax/interpolation với placeholder hợp lệ | Containers đã chạy |
| docker-start.log, environment.log | Thiếu Docker executable/daemon; gh token invalid | Source backend có lỗi |
| migrate-attempt.log, seed-attempt.log | Kết nối DB audit trống thất bại | SQL migration/seed bị sai |
| git-history.log, branches.log | Commit/file metadata và refs tại máy | Tên thành viên chính thức, issue/CI remote |
| secret-scan.json, history-secret-scan.json | Phạm vi regex và hạn chế | Chứng nhận repo không có secret |
| source-inventory.json | Hash tracked snapshot trước khi cập nhật bộ tài liệu | Mã nguồn không đổi mãi sau audit |

Log npm cài đặt ban đầu lỗi sandbox được giữ cùng log cài thành công có hậu tố `-network`. Kết luận cuối dựa vào build/test thực tế, không dùng lỗi mạng ban đầu để nói không chạy được build.

## Rà soát ảnh lưu sẵn

Ảnh `docs/evidence/01`–`13` và swagger-ui.png là dữ liệu đã commit trong `4c754f3`, không do phiên audit tạo. Đã đọc nội dung ảnh API; ảnh status200/done không chứng minh AI thực. Ảnh01 cần che JWT/password demo trước công bố. Ảnh02 accepted0/duplicated1 chỉ minh họa duplicate. **Ảnh12 nhãn422 nhưng HTTP/body429**, không dùng làm bằng chứng validation422. Giữ ảnh gốc; chụp mới, đặt tên theo status thực tế và ghi thời gian/commit/môi trường.

## Bảng đóng góp có thể xác minh từ Git

| Thành viên / định danh | Phần việc quan sát | File/module | Bằng chứng | Trạng thái |
| --- | --- | --- | --- | --- |
| BangDo (Git author; cần nhóm xác nhận họ tên/MSSV) | Thêm contract | docs/openapi.yaml | 8154262 | Xác minh metadata local |
| BangDo (Git author) | Brief, progress và ảnh | docs/week12-*.md; docs/evidence/ | 4c754f3 | Xác minh file; chưa xác nhận ai chạy demo |
| laiquanghai2k6 (Git author; chưa gộp với tên khác) | Sửa cú pháp type/assertion trong backend | backend/src/platform.ts; reviews.ts | bb0219b | Xác minh metadata local |
| laiquanghai2k6 (Git author) | Initial import | Nhiều file trong repository | 2703785 | Không suy ra tác giả toàn bộ mã từ import |
| Lại Quang Hải (Git author) | CODEOWNERS, merge | .github/CODEOWNERS; merge commits | 261c962; 6d96558 #1; 8bc6aa7 #3 | Metadata local; cần xác nhận người/role |
| [Họ tên/MSSV cần bổ sung] | Kiểm thử PostgreSQL/Redis và worker | backend/test; demo evidence | [issue/PR/log] | Chưa xác minh |
| [Họ tên/MSSV cần bổ sung] | Extension/OAuth/Shopee live | extension/src/ | [issue/PR/video] | Chưa xác minh |

Commit e6e93e6 trên origin/chores/expose-postgres-port chưa nằm trong main; không đưa thay đổi publish port vào phần main đã hoàn thành. URL tham chiếu theo merge metadata: https://github.com/laiquanghai2k6/shopee-extension/pull/1 và /pull/3; chưa xác nhận thông tin từ remote. Issue/backlog/CI: chưa thu thập vì gh token invalid; không tự đăng nhập hay thay token.

## Phân công tuần tới để nhóm điền

| Thành viên | Phần việc đề xuất | File/module | Bằng chứng cần nộp | Trạng thái |
| --- | --- | --- | --- | --- |
| [Tên backend] | Môi trường DB, migration/seed, CRUD và Swagger | backend; docs/openapi.yaml | PR + log DB/demo + contract diff | Chưa phân công chính thức |
| [Tên QA] | Suite E2E, validation422, worker done/retry | backend/test; evidence | Test log + ảnh + SQL snapshots | Chưa phân công chính thức |
| [Tên extension] | Chrome/OAuth/CORS, review Shopee | extension | PR + video/ảnh source → ingest | Chưa phân công chính thức |
| [Tên vận hành/AI] | AI config, HttpAiClient, p95/Redis fault | worker; compose; observability | PR + log AI/load/fault | Chưa phân công chính thức |
| [Tên điều phối] | Góp ý12, backlog, phân công, slide/hồ sơ | docs | Biên bản, links issue/PR, slide export | Chưa phân công chính thức |

## Checklist nghiệm thu và nộp trước buổi học

- [x] Đọc PDF A–E; map source và chỉ rõ phần có code/chạy/test.
- [x] Có báo cáo PDF 2 trang, bản sửa được, nội dung 7 slide và demo macOS.
- [x] Backend/extension lint + build đạt; 1 unit mock đạt; lưu logs.
- [x] API HTTP tạm, JWT negative, UUID422 và dependency503 được thử.
- [ ] Bổ sung nhóm/lớp/họ tên/MSSV, góp ý giảng viên tuần12 và tác động phân công.
- [ ] Sửa/cài môi trường Docker riêng; clone sạch và xác nhận version/runtime.
- [ ] PostgreSQL/Redis healthy, /readyz200, migration/reapply/seed pass.
- [ ] Demo ít nhất3 API liên quan bằng Swagger/Postman trên DB thật; SQL trước/sau.
- [ ] Job queued → done, result khớp SQL và evidence review; nói rõ AI mock.
- [ ] Owner200/non-owner403; thiếu token401; payload sai422, chụp status thực.
- [ ] Chạy toàn bộ npm test với DB/Redis; lưu kết quả; chưa có coverage thì không ghi %.
- [ ] Hoàn thiện Swagger response/error/header/validation schemas; kiểm tra contract.
- [ ] Che token/password ảnh01; thay ảnh12; không công bố private test files.
- [ ] Thu thập commit/PR/issue và từng thành viên xác nhận đóng góp; kiểm tra CI remote.
- [ ] Chốt phạm vi/DoD từng mục MVP trước khi tính tỷ lệ hoàn thành.
- [ ] Nộp repo URL, OpenAPI/Swagger URL dùng được, report1–2 trang, slide5–7 trang và evidence.
- [ ] Chạy thử phần thuyết trình; mỗi thành viên giải thích được nghiệp vụ/code mình phụ trách.
