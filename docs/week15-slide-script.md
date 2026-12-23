# Giải thích chi tiết & Kịch bản thuyết trình 11 Slide — Tuần 15

**Slide áp dụng:** `output/slides/Shopee-Review-Analyzer-Tuan-15.pptx` (11 slide)  
**Thời lượng thuyết trình dự kiến:** ~6–7 phút (dành phần thời gian còn lại cho Demo trực tiếp theo `docs/week15-demo-playbook.md`).

---

## Slide 1 — Trang bìa: *Shopee Review Analyzer*
- **Trọng tâm:** Giới thiệu tên đề tài, bối cảnh bảo vệ Tuần 15 và 3 trụ cột chính (*Kiến trúc SOA · Kiểm thử · Giám sát*).
- **Lời nói mẫu (~15 giây):**
  > *"Em chào thầy ạ. Hôm nay nhóm trình bày báo cáo bảo vệ Tuần 15 của dự án Shopee Review Analyzer — hệ thống phân tích đánh giá sản phẩm bằng kiến trúc SOA và AI, tập trung vào 3 trọng tâm: kiến trúc dịch vụ, kiểm thử chất lượng & hiệu năng, và giám sát vận hành vòng đời API."*

---

## Slide 2 — *Bài toán và phạm vi sản phẩm*
- **Giải thích kỹ thuật:** Nêu rõ nỗi đau thực tế (review Shopee rất nhiều nhưng nhiễu, nhận xu, spam) và 4 hạng mục đã triển khai hoàn chỉnh: thu thập/truy vấn theo sản phẩm, phân tích cảm xúc/5 khía cạnh/dấu hiệu đáng ngờ, hỏi đáp có trích dẫn review thật, và REST API chuẩn OpenAPI cho ứng dụng bên ngoài tích hợp.
- **Lời nói mẫu (~30 giây):**
  > *"Trên Shopee một sản phẩm có hàng trăm đến hàng nghìn đánh giá nhưng lẫn rất nhiều bình luận nhận xu hoặc spam. Nhóm xây dựng Extension thu thập dữ liệu, đẩy về Backend lưu trữ và phân tích cảm xúc, 5 khía cạnh, dấu hiệu đáng ngờ, kèm trợ lý hỏi đáp có trích dẫn review thật. Đồng thời toàn bộ nghiệp vụ được mở qua REST API có tài liệu OpenAPI để các ứng dụng khác tích hợp."*

---

## Slide 3 — *Kiến trúc xử lý bất đồng bộ*
- **Giải thích kỹ thuật:** Điểm cốt lõi cần nhấn mạnh là **tách biệt HTTP API nhẹ khỏi tác vụ AI nặng** bằng `Redis (BullMQ)` + `Worker` + `AI Service` (vì AI chạy CPU mất ~16,5 giây cho 128 review; nếu gọi đồng bộ sẽ làm treo HTTP request). PostgreSQL lưu bền vững review và kết quả phân tích; Prometheus thu metrics từ cả API và AI Service rồi vẽ dashboard trên Grafana.
- **Lời nói mẫu (~45 giây):**
  > *"Đây là kiến trúc hướng dịch vụ của nhóm. Chrome Extension chỉ giao tiếp với Backend NestJS qua REST API. Khi nhận yêu cầu phân tích nặng, Backend không xử lý trực tiếp mà lưu dữ liệu vào PostgreSQL và đẩy job vào hàng đợi BullMQ trên Redis. Tiến trình Worker chạy nền sẽ lấy job gọi sang AI Service (chạy PyTorch và Ollama) rồi ghi kết quả lại vào PostgreSQL. Toàn bộ lưu lượng và độ trễ của API lẫn AI Service đều được Prometheus thu thập và hiển thị lên Grafana."*

---

## Slide 4 — *Luồng demo từ review đến kết quả*
- **Giải thích kỹ thuật:** 4 bước tương ứng 4 endpoint thực tế:
  1. **Thu thập:** `POST /api/v1/reviews/ingest` (lô ≤ 50 review, có `Idempotency-Key`, chống trùng DB).
  2. **Truy vấn:** `GET /api/v1/products/:itemId/reviews` (phân trang cursor, lọc sao/media, cache `ETag / 304`).
  3. **Tạo phân tích:** `POST /api/v1/products/:itemId/analyses` (trả ngay `202 Accepted` + `Location` + mã job).
  4. **Xem kết quả:** Polling `GET /api/v1/analyses/:id` và hỏi đáp `POST /api/v1/analyses/:id/chat`.
- **Lời nói mẫu (~30 giây):**
  > *"Luồng nghiệp vụ chính gồm 4 bước: Extension gửi review theo từng lô vào API ingest có khóa chống trùng; dữ liệu được truy vấn lại theo sản phẩm với phân trang cursor; khi người dùng bấm phân tích, API trả ngay mã `202 Accepted` cùng mã job; cuối cùng client polling trạng thái cho tới khi xong để hiển thị báo cáo và dẫn chứng."*

---

## Slide 5 — *Chiến lược kiểm thử theo tầng*
- **Giải thích kỹ thuật:** Tổ chức theo **4 tầng hoàn chỉnh**:
  1. **Unit / Integration:** Vitest (Backend & Extension) + `unittest` (AI Service).
  2. **Contract:** **Pact** kiểm chứng hợp đồng 2 chiều (`Backend ↔ AI Service` và `Extension ↔ Backend`); **Ajv** + **Spectral** đối chiếu JSON response và đặc tả `docs/openapi.yaml`.
  3. **System / E2E:** Chạy `api.e2e.test.ts` trên PostgreSQL và Redis thật trong Docker / GitHub Actions CI.
  4. **Performance:** Kết hợp **k6** (tải cơ bản 5 VU) và **Locust** (tải tăng bậc tới 250–500 VU).
- **Lời nói mẫu (~40 giây):**
  > *"Về bảo đảm chất lượng, nhóm tổ chức kiểm thử theo 4 tầng: tầng Unit và Integration kiểm tra logic từng module và luồng API; tầng Contract dùng Pact và Ajv để đảm bảo Extension, Backend và AI Service không bao giờ bị lệch hợp đồng OpenAPI; tầng System/E2E chạy trên PostgreSQL và Redis thật trong CI; và cuối cùng là đo tải bằng k6 và Locust."*

---

## Slide 6 — *Coverage và kiểm thử giao diện*
- **Giải thích các con số (dễ bị thầy hỏi):**
  - `81,38%` (153/188 dòng) và `85,71%` (18/21 nhánh) là phép đo V8 chọn lọc cho riêng module nghiệp vụ trọng tâm `analyses.ts`. *(Trên toàn bộ `backend/src/`, độ phủ dòng lệnh đạt trên **93%** và `ai-service` đạt **77–79%**).*
  - `2/2` Extension UI: 2 ca kiểm thử giao diện hiển thị vùng báo cáo bằng **Playwright** trên Chrome.
- **Lời nói mẫu (~30 giây):**
  > *"Trong phép đo độ phủ chọn lọc cho module phân tích cốt lõi `analyses.ts`, V8 ghi nhận 81,38% độ phủ dòng và 85,71% độ phủ nhánh. Với toàn bộ backend, độ phủ dòng đạt trên 93% và AI Service đạt gần 79%. Phía giao diện Extension cũng có 2/2 ca kiểm thử hiển thị báo cáo bằng Playwright."*

---

## Slide 7 — *Thiết kế bài đo tải Locust*
- **Giải thích thông số:**
  - **Step-load (tăng theo bậc):** Mục tiêu **500 users**, cứ mỗi **120 giây** tăng thêm **50 users** (tốc độ sinh user tối đa 5 users/giây) để tìm chính xác ngưỡng chịu tải thay vì dội 500 user ngay lập tức.
  - **5 users phân tích:** Tách riêng 5 user chạy tác vụ nặng `create analysis` (50 review/job) cho sát thực tế sử dụng.
  - **Dừng sớm an toàn:** Tự dừng nếu tỷ lệ lỗi `> 5%` hoặc `p95 > 2.000 ms` kéo dài 30 giây.
- **Lời nói mẫu (~40 giây):**
  > *"Để tìm giới hạn chịu tải thực tế của 1 replica Backend, nhóm thiết kế bài đo tăng bậc bằng Locust với mục tiêu 500 người dùng ảo: cứ mỗi 2 phút tăng thêm 50 user. Tài khoản và dữ liệu mẫu được tạo sẵn ngoài vòng đo để tránh nhiễu. Script có cơ chế tự dừng nếu tỷ lệ lỗi vượt 5% hoặc p95 vượt 2 giây trong 30 giây."*

---

## Slide 8 — *Locust ghi nhận tối đa 250 users*
- **Giải thích con số (Slide ăn điểm nhất về phân tích hiệu năng):**
  - **250 / 500 users (9 phút 25 giây):** Mức tải cao nhất hệ thống đạt được trước khi chạm ngưỡng dừng sớm trên 1 replica local.
  - **30.927 request · 54,58 req/s · `p50 = 41 ms` · `p95 = 900 ms` · `p99 = 5.000 ms`.**
  - **Phân tích 515 lỗi (1,67%):**
    - **`266` lỗi `HTTP 429`:** Do **Rate Limit (`120 req/phút`) chặn đúng thiết kế**, không phải lỗi sập server.
    - **`249` lỗi kết nối bị đóng:** Do 1 replica Node.js/PostgreSQL chạm ngưỡng bão hòa CPU và connection pool (tập trung ở `ingest`: 297/3.758 = 7,9%).
- **Lời nói mẫu (~50 giây):**
  > *"Kết quả đo tăng bậc cho thấy 1 replica Backend chịu tải thực tế tới mốc 250 user đồng thời, xử lý gần 31.000 request với thông lượng 54,58 req/s, p50 chỉ 41 ms và p95 là 900 ms. Tỷ lệ lỗi chung là 1,67% gồm 515 lỗi — trong đó hơn một nửa (266 ca) là HTTP 429 do cơ chế Rate Limit chủ động chặn đúng thiết kế, và 249 ca là đứt kết nối khi 1 replica chạm ngưỡng bão hòa. Đây là cơ sở để nhóm đề xuất scale ngang nhiều replica và read replica khi vượt 100–200 user."*

---

## Slide 9 — *Giám sát bằng Prometheus và Grafana*
- **Giải thích 4 trụ cột (4 Golden Signals):**
  1. **Traffic:** Lưu lượng request theo dịch vụ trong cửa sổ 5 phút (`rate(http_requests_total[5m])`).
  2. **Errors:** Tỷ lệ lỗi HTTP `5xx` và nhóm lỗi ứng dụng.
  3. **Latency & Apdex (`T = 500 ms`):** `p50/p95/p99` tính từ histogram; **Apdex** là chỉ số hài lòng người dùng với ngưỡng hài lòng `500 ms` (≤ 500 ms = hài lòng, 500 ms–2 s = chấp nhận, > 2 s = chậm).
  4. **Tài nguyên:** CPU theo số lõi, **RAM RSS** (bộ nhớ thực tiến trình chiếm) và **event loop lag** của Node.js (phát hiện block CPU). *(Kết hợp gom log JSON có `X-Request-Id` qua Alloy + Loki).*
- **Lời nói mẫu (~35 giây):**
  > *"Hệ thống giám sát được xây dựng theo đủ 4 tín hiệu vàng trên Prometheus và Grafana: Traffic theo cửa sổ 5 phút, tỷ lệ lỗi 5xx, độ trễ p50/p95/p99 kết hợp chỉ số hài lòng Apdex với ngưỡng 500 ms, và tài nguyên hệ thống gồm CPU, RAM RSS cùng độ trễ event loop của Node.js. Ngoài ra log JSON có `X-Request-Id` được gom tập trung qua Alloy và Loki."*

---

## Slide 10 — *Benchmark AI cho thấy batch lớn tốn thời gian*
- **Giải thích con số:**
  - Thời gian `/analyse` trên CPU tăng tuyến tính theo kích thước batch: 1 review `0.076 s` → 8 review `0.796 s` → 32 review `4.114 s` → **128 review `16.495 s`** (~7,8 review/giây).
  - **Ý nghĩa kiến trúc:** Chính con số `16,5 giây` này chứng minh thiết kế bất đồng bộ `BullMQ + 202 Accepted` ở Slide 3 là bắt buộc.
  - **Cảm xúc `69,0%` (`macro-F1 0,681` trên 300 mẫu gán nhãn tay):** Phản ánh trung thực độ khó của lớp trung tính (tích cực F1 `0,847`, tiêu cực `0,739`, trung tính `0,459`).
- **Lời nói mẫu (~40 giây):**
  > *"Nhóm cũng đo trực tiếp độ trễ và độ chính xác của AI Service trên CPU. Thời gian xử lý tăng tuyến tính từ 76 ms cho 1 review lên 16,5 giây cho 128 review — con số này khẳng định việc tách xử lý bất đồng bộ qua BullMQ là bắt buộc để không treo API. Về chất lượng phân loại cảm xúc trên 300 mẫu gán nhãn tay, mô hình đạt accuracy 69% và macro-F1 0,681."*

---

## Slide 11 — *Vòng đời API và trải nghiệm tích hợp*
- **Giải thích kỹ thuật:** Đây là phần tài liệu & cơ chế vòng đời (`docs/api-lifecycle.md`, `docs/developer-guide.md`, `@Deprecated`/`DeprecationInterceptor` trong `backend/src/platform.ts`).
- **Lời nói mẫu (~40 giây):**
  > *"Cuối cùng là quản lý vòng đời và phát triển API như một sản phẩm. Toàn bộ API dùng URI Versioning `/api/v1` kèm header `X-API-Version-Served`. Với thay đổi phá vỡ hợp đồng, nhóm đã thiết kế lộ trình chuyển đổi `v1 → v2` song song 90 ngày và cài đặt sẵn `@Deprecated` cùng `DeprecationInterceptor` trong `platform.ts` — tự động trả header `Sunset`/`Link` trước hạn và chặn `410 Gone` khi quá hạn. Tài liệu OpenAPI, Developer Guide và quy trình release/incident runbook đều đã hoàn thiện để developer mới tích hợp trong dưới 5 phút. Em xin chuyển sang phần demo trực tiếp ạ!"*

---

## Chuyển tiếp mượt từ Slide 11 sang Demo trực tiếp
Sau câu chốt ở Slide 11, mở terminal chạy theo kịch bản [docs/week15-demo-playbook.md](week15-demo-playbook.md):
1. Demo Extension thật trên Shopee (1 phút).
2. Chạy `.\tests\run-coverage.ps1` + `npm.cmd --prefix backend run test:contract` (2 phút).
3. Demo Security (`401 RFC 7807`, brute-force `429`) + mở `step500.html` / Grafana (2 phút).
4. Chạy test `410 Gone` minh họa chuyển đổi `v1 → v2` (1 phút).
