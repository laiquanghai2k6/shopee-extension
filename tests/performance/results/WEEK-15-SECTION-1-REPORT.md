# Báo cáo tuần 15 · Mục 1 — Kiểm thử tự động và đánh giá hiệu năng

**Dự án** Shopee Review Analyzer API  
**Ngày kiểm chứng** 12/12/2026, giờ Việt Nam (UTC+7)  
**Phạm vi** Backend và các endpoint HTTP của API  
**Phiên bản backend** `3a86000`, với kịch bản k6 trong thư mục [tests/performance](../)

**Kết quả chính.** Backend pass **18/18 test**. Smoke pass **5/5 check**. Bài tải tối đa 5 VU chạy 2 phút 30 giây và pass **1.208/1.208 request**, với p50 **10,61 ms**, p95 **17,01 ms** và throughput **8,03 request/giây**.

## 1. Kiểm thử tự động

Chạy `npm run db:migrate` rồi `npm test` trong thư mục `backend`. Lần chạy dùng Node.js 22.20.0, Vitest 3.2.7, PostgreSQL 17 và Redis 7. PostgreSQL và Redis được tạo riêng cho lần kiểm thử. [Cấu hình CI của bộ test](../../../.github/workflows/ci.yml)

| Bộ test | Nội dung chính | Pass | Fail |
|---|---|---:|---:|
| [Hợp đồng client nội bộ](../../../backend/test/core.test.ts) | Dữ liệu gửi đi và các trường kết quả nhận về | 1 | 0 |
| [API phân tích và chat](../../../backend/test/analysis-chat.test.ts) | Quyền truy cập, dữ liệu review lưu theo từng lần phân tích và báo cáo | 5 | 0 |
| [Logic trả lời về review](../../../backend/src/analysis-chat.spec.ts) | Số liệu theo mẫu, ví dụ đánh giá lệch sao và câu hỏi tiếp nối | 6 | 0 |
| [API E2E](../../../backend/test/api.e2e.test.ts) | Đăng ký, đăng nhập, ghi và phân trang review, quyền truy cập kết quả, giới hạn đăng nhập | 6 | 0 |
| **Tổng** | **12 test đơn vị và 6 test E2E** | **18** | **0** |

**Coverage.** Dự án chưa cấu hình provider coverage của Vitest. Báo cáo này chưa có số liệu coverage. [Cấu hình test của backend](../../../backend/package.json)

**Phạm vi còn thiếu bằng chứng tự động.** Bộ E2E kiểm tra tạo job phân tích và quyền truy cập kết quả. Luồng từ worker đến kết quả phân tích hoàn tất chưa có test E2E trong bộ này. Test đăng nhập Google dùng phản hồi giả lập. [Test API E2E](../../../backend/test/api.e2e.test.ts)

## 2. Kiểm thử hiệu năng API

K6 v2.1.0 chạy trên macOS x86-64. Backend, PostgreSQL 17 và Redis 7 chạy trên Docker local với cơ sở dữ liệu tạm. Backend chỉ nhận kết nối từ localhost. Mỗi VU trong bài tải dùng một tài khoản test riêng. Token được tạo và đưa vào bản sao kịch bản trước khi đo. [Kịch bản tải](../load-test-short.js)

| Lần chạy | Cấu hình và workload | Request thành công | p50 | p95 | Throughput | Lỗi HTTP |
|---|---|---:|---:|---:|---:|---:|
| Smoke | 1 VU, 1 vòng. Đăng ký → đăng nhập → ingest → đọc review | 4/4 | 270,68 ms | 519,21 ms | 1,29 req/s | 0% |
| Load ngắn | Tăng lên 5 VU trong 30 giây, giữ 5 VU trong 90 giây, giảm tải trong 30 giây. Mỗi vòng ghi 2 review rồi đọc danh sách của cùng sản phẩm | 1.208/1.208 | 10,61 ms | 17,01 ms | 8,03 req/s | 0% |

Smoke đạt **5/5 check** và ngưỡng p95 dưới 600 ms. Load ngắn đạt **1.812/1.812 check**, ngưỡng p95 dưới 600 ms và tỷ lệ lỗi dưới 5%. Số lượt check lớn hơn số request vì một response có thể được kiểm tra nhiều điều kiện. Throughput trong bảng là `http_reqs/s` của k6.

Sáu kịch bản stress, spike, soak và scalability cũng pass lượt chạy chẩn đoán với **5 VU × 3 vòng cho mỗi kịch bản**. Các lượt này xác nhận luồng HTTP ở cấu hình ngắn. Bằng chứng tải kéo dài của báo cáo là lượt 5 VU trong 150 giây.

### Vấn đề quan sát được và cải tiến

Ở lượt thử trước với **tối đa 20 VU dùng chung 5 tài khoản**, **766/2.373 request ingest trả `429`**. Cả 2.373 lượt đọc đều thành công. API giới hạn ingest ở **120 request trong 60 giây cho mỗi tài khoản**. Nhiều VU cùng dùng một tài khoản nên cùng tiêu thụ giới hạn đó. [Cấu hình giới hạn ingest](../../../backend/src/reviews.ts)

Cấu hình hiện tại cấp một tài khoản riêng cho mỗi VU và giảm tải xuống **tối đa 5 VU**. Trong lượt đo mới, cả **604 lượt ingest và 604 lượt đọc** đều thành công. Kết quả xác nhận workload 5 VU trên môi trường thử nghiệm. Ngưỡng tải ở 20 hoặc 50 VU với tài khoản riêng vẫn cần đo riêng.

## 3. Tái hiện khi bảo vệ

Chuẩn bị Docker Compose, k6, `jq` và file `.env` theo [README dự án](../../../README.md). Dùng stack local dành cho demo với API trên cổng 8000. Chạy các lệnh sau từ thư mục gốc repo trên macOS hoặc Linux.

~~~bash
docker compose up -d --build --wait postgres redis backend
curl -fsS http://localhost:8000/readyz

(
  set -eu
  umask 077
  demo_dir=$(mktemp -d)
  trap 'rm -rf "$demo_dir"' EXIT

  cp tests/performance/*.js tests/performance/create-tokens.sh \
    tests/performance/update-all-tokens.sh "$demo_dir/"
  cd "$demo_dir"

  bash create-tokens.sh > tokens.json
  jq -e 'length == 5 and all(.[]; (.token | test("^eyJ[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+$")))' tokens.json >/dev/null
  bash update-all-tokens.sh

  k6 run --no-color load-test-short.js
  k6 run --no-color smoke-test.js
)
~~~

Bài load dùng token đã cấp và chạy trước smoke. Khi bài load kết thúc, cửa sổ rate limit của lượt cấp tài khoản đã qua. Khi demo, dùng dòng `http_req_failed`, `http_req_duration` và `http_reqs` để trình bày tỷ lệ lỗi, p50/p95 và throughput.

## 4. Trích kết quả thực thi

**Vitest** — 19:29 ngày 12/12/2026 (UTC+7)

~~~text
Test Files  4 passed (4)
     Tests  18 passed (18)
  Duration  5.60s
~~~

**k6 load ngắn** — 19:21–19:23 ngày 12/12/2026 (UTC+7)

~~~text
errors{type:business}           rate<0.05  rate=0.00%
http_req_duration{type:business} p(95)<600 p(95)=17.01ms
checks_succeeded                100.00% 1812 out of 1812
http_req_duration               med=10.61ms p(95)=17.01ms
http_req_failed                 0.00% 0 out of 1208
http_reqs                       1208 8.034076/s
iterations                      604
vus_max                         5
~~~

**Nguồn tiêu chí** — tài liệu hướng dẫn báo cáo tuần 15, mục A.1 về kiểm thử tự động và hiệu năng, mục B về bằng chứng hiệu năng và mục C về demo tái hiện được.
