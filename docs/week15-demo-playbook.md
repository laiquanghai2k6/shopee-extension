# Kịch bản chạy Demo chi tiết — Bảo vệ Tuần 15

**Dự án:** Shopee Review Analyzer  
**Thư mục chạy lệnh:** `c:\Users\Carbon\Documents\GitHub\shopee-extension` (Windows PowerShell)  
**Mục đích:** Hướng dẫn từng bước, từng lệnh, ý nghĩa tham số và kết quả kỳ vọng để demo trực tiếp trước giảng viên ở buổi Final Defense Tuần 15.

---

## 0. Chuẩn bị hạ tầng (1 phút trước khi lên bảng)

Mở 2 cửa sổ PowerShell:

```powershell
# Cửa sổ 1 — Bật Ollama (0.0.0.0 để container ai-service gọi qua host.docker.internal)
$env:OLLAMA_HOST = "0.0.0.0:11434"
ollama serve
```

```powershell
# (Chạy 1 lần duy nhất sau khi pull nhánh mới để cài gói ajv & pact cho Contract Test)
npm.cmd --prefix backend install

# Cửa sổ 2 — Bật toàn bộ Docker stack và kiểm tra tình trạng sẵn sàng
docker compose up -d
curl.exe http://localhost:8000/readyz
```

- **Kết quả kỳ vọng:** `{"status":"ok"}` (HTTP `200`, xác nhận PostgreSQL và Redis đều kết nối tốt).
- **Mở sẵn 4 tab Chrome:**
  1. Swagger UI: `http://localhost:8000/docs`
  2. Grafana (Performance Dashboard + Loki Logs): `http://localhost:3000`
  3. Prometheus: `http://localhost:9090`
  4. Một trang sản phẩm Shopee (đã cài Chrome Extension *Shopee Review Analyzer*)

---

## 1. Demo ngắn luồng nghiệp vụ ổn định (1–2 phút)

- Trên tab Shopee, bấm mở **Chrome Extension** cho thấy hệ thống thu thập review, hiển thị báo cáo cảm xúc/khía cạnh và gợi ý sản phẩm hoạt động thật (hoặc gọi thử `GET /readyz` trên Swagger UI `/docs`).
- Chuyển nhanh sang phần chứng minh chất lượng (trọng tâm của Tuần 15).

---

## 2. Chạy tách riêng từng tầng kiểm thử chức năng

### 2.1 Tầng 1 — Unit Test (Backend + Extension — không cần Docker)
```powershell
npm.cmd --prefix backend run test:unit
```
- **Tham số:** `--prefix backend` trỏ vào `backend/package.json`; script `test:unit` chạy `vitest run` trên 7 file: `core.test.ts`, `analysis-chat.spec.ts`, `unit.platform.test.ts`, `unit.worker-app.test.ts`, `unit.extension.test.ts`, `recommendation-profile.test.ts`, `reviews.behavior.test.ts`.
- **Kết quả kỳ vọng:** 7/7 file — **33/33 PASS** *(29/29 Backend + 4/4 Extension)* (~5 giây).
- **Chạy thêm Unit Test cho script phân tích Locust:**
  ```powershell
  python -m unittest discover -s tests/performance -p "test_*.py" -v
  ```
  - **Kết quả kỳ vọng:** **5/5 PASS**.

### 2.2 Tầng 2 — Integration Test (Controller + Service + HTTP + PostgreSQL)
```powershell
npm.cmd --prefix backend run test:integration
```
- **Chi tiết:** Chạy 4 file: `analysis-chat.test.ts` (5), `integration.api-flows.test.ts` (6), `system.http.test.ts` (3 — Supertest kiểm tra HTTP `/livez`, `/readyz`, `/metrics`) → **14/14 PASS** local, cộng thêm `reviews.postgres.test.ts` (**2/2 PASS** khi đặt `TEST_DATABASE_URL`) = **16/16 PASS**.
- **Chạy riêng bộ test tích hợp PostgreSQL thật (nếu muốn demo concurrency):**
  ```powershell
  $env:TEST_DATABASE_URL = "postgres://app:<POSTGRES_PASSWORD>@127.0.0.1:5432/reviews"
  npx.cmd --prefix backend vitest run test/reviews.postgres.test.ts --reporter=verbose
  Remove-Item Env:TEST_DATABASE_URL
  ```
  - **Cơ chế an toàn:** Tự tạo schema PostgreSQL ngẫu nhiên riêng, chạy migration, test 2 request ingest đồng thời trùng `Idempotency-Key` và phân trang, sau đó tự `DROP SCHEMA`.

### 2.3 AI Service — Unit & Server Integration Test (Python)
```powershell
python -m unittest discover -s ai-service -p "test_*.py" -v
```
- **Tham số:** `-s ai-service` (thư mục nguồn), `-p "test_*.py"` (mẫu tên file test), `-v` (in chi tiết từng hàm test).
- **Kết quả kỳ vọng:** **36/36 PASS** Unit (`test_aspects` 3, `test_review_risk` 3, `test_report_details` 5, `test_review_relevance` 3, `test_review_chat` 22) + **5/5 PASS** `test_server.py` (trong Docker/CI) = **41/41 PASS**.

### 2.4 Tầng 3 — System / E2E Test (chạy trên Postgres + Redis thật)
```powershell
npm.cmd --prefix backend run test:system
```
- **Chi tiết:** Chạy `test/api.e2e.test.ts` (6 kịch bản xuyên suốt không mock: `register → ingest → idempotency → pagination → ETag 304 → archive`).

---

## 3. Đo độ phủ dòng lệnh và nhánh (Line & Branch Coverage)

### 3.1 Chạy gộp cả Backend + AI Service (1 lệnh duy nhất)
```powershell
powershell -ExecutionPolicy Bypass -File .\tests\run-coverage.ps1
Start-Process .\backend\coverage\index.html
```
- **Tham số bên trong script:**
  - **Backend (`Vitest + V8`):** `--coverage --coverage.provider=v8 --coverage.include=src/**/*.ts --coverage.exclude=src/main.ts --coverage.exclude=src/migrate.ts --coverage.exclude=src/seed.ts`.
  - **AI Service (`Python coverage`):** `coverage run --branch --source=. --omit="test_*.py,test.py,scripts/*"` → `coverage report -m` (`--branch` đo cả độ phủ nhánh, `-m` liệt kê số dòng chưa phủ `Missing`).
- **Kết quả kỳ vọng đọc cho giảng viên:**
  - **Backend:** **> 93% Lines**; `app.ts`, `platform.ts`, `worker.ts`, `archive.ts` đạt **100%**, `reviews.ts` **98.8%**, `auth.ts` **97.8%**.
  - **AI Service:** **77–79% Line + Branch**; `aspects.py`, `review_risk.py`, `report_details.py`, `review_relevance.py` đạt **100%**, `server.py` **81–85%**.
  - Mở `backend/coverage/index.html` trên trình duyệt để chỉ trực quan từng dòng xanh/đỏ.

### 3.2 Chạy đo độ phủ riêng cho Unit Test (nếu thầy hỏi)
```powershell
npm.cmd --prefix backend run test:unit -- --coverage --coverage.provider=v8 --coverage.include=src/**/*.ts --coverage.exclude=src/**/*.spec.ts --coverage.exclude=src/main.ts --coverage.exclude=src/migrate.ts --coverage.exclude=src/seed.ts
```

---

## 4. Kiểm thử hợp đồng API (Contract Testing — OpenAPI + Spectral + Pact)

```powershell
# 1. Kiểm tra cú pháp & lược đồ OpenAPI 3.0 (Swagger Parser)
npm.cmd --prefix backend run validate:openapi

# 2. Kiểm tra quy tắc chuẩn thiết kế API (Spectral + .spectral.yaml)
npm.cmd --prefix backend run lint:openapi

# 3. Chạy Contract Test (Ajv đối chiếu response với openapi.yaml + Pact Consumer Backend -> AI)
npm.cmd --prefix backend run test:contract

# 4. Kiểm tra hợp đồng phía Chrome Extension (type & validator sinh từ OpenAPI)
npm.cmd --prefix extension run test:contracts
```
- **Kết quả kỳ vọng:** 0 lỗi Spectral, toàn bộ **9/9 Contract Test PASS** (`openapi.contract` 3, `pact.consumer` 1, `extension.pact` 2, `extension.provider` 1, `extension/api-contract` 2/2), sinh file hợp đồng Pact tại `backend/pacts/`.

---

## 5. Minh họa thay đổi API ảnh hưởng Consumer (`v1 → v2` & `410 Gone`)

1. Mở VS Code chỉ vào:
   - Cơ chế thật: `backend/src/platform.ts` (dòng 43–63 — `@Deprecated` và `DeprecationInterceptor`).
   - Bài test minh họa 3 trạng thái `normalV1`, `deprecatedV1` (hạn 2099 → trả 3 header `Deprecation`, `Sunset`, `Link` trỏ sang `/api/v2/analyses/:id`), `expiredV1` (hạn 2020 → chặn `410 Gone`): `backend/test/unit.platform.test.ts` (dòng 120–169).
2. Chạy kiểm chứng ngay tại terminal:
```powershell
npx.cmd --prefix backend vitest run test/unit.platform.test.ts -t "410 Gone" --reporter=verbose
```
- **Tham số:** `-t "410 Gone"` lọc đúng test case `DeprecationInterceptor`; `--reporter=verbose` in đầy đủ tên ca kiểm thử.

---

## 6. Demo trực tiếp kiểm thử Bảo mật (Security — OWASP)

```powershell
# 1. Truy cập thiếu JWT -> chứng minh 401 chuẩn RFC 7807 (application/problem+json) + X-Request-Id
curl.exe -i http://localhost:8000/api/v1/products/67890/reviews

# 2. Gửi sai mật khẩu 6 lần liên tiếp -> chứng minh Redis Rate Limit (5 req/60s/IP) chặn lượt 6 bằng 429
1..6 | ForEach-Object { '{"email":"a@b.com","password":"wrongpassword"}' | curl.exe -s -o NUL -w "Lan $_ : HTTP %{http_code}`n" -X POST http://localhost:8000/api/v1/auth/login -H "Content-Type: application/json" --data-binary "@-" }

# 3. Kiểm tra lỗ hổng thư viện production (0 vulnerabilities sau khi vá drizzle-orm 0.45.4)
npm.cmd --prefix backend audit --omit=dev
```
- **Tham số `curl.exe`:** `-i` in đầy đủ status line và headers (`Content-Type: application/problem+json`, `X-Request-Id`, `X-API-Version-Served`); `-w` in gọn mã HTTP từng lượt (`401` lượt 1–5, **`429`** lượt 6).

---

## 7. Demo kiểm thử Hiệu năng (k6 + Locust) & Giám sát (Metrics / Grafana)

```powershell
# 1. Mở báo cáo biểu đồ Locust tăng bậc 500 VU (30.927 req, 54.58 req/s, p50=41ms, p95=900ms)
Start-Process .\tests\performance\results\step500.html

# 2. Mở báo cáo Locust 150 VU (15.586 req, 42.49 req/s, 0.05% lỗi, p50=27ms, p95=660ms)
Start-Process .\tests\performance\results\run150.html

# 3. Xem metrics trực tiếp từ Backend (lọc đúng counter & histogram HTTP)
curl.exe -s http://localhost:8000/metrics | Select-String -Pattern "^http_requests_total|^http_request_duration_seconds_(sum|count)"
```
- **Mở trên trình duyệt:**
  - **Grafana:** `http://localhost:3000` (Dashboard hiệu năng `performance.json` + nguồn log **Loki** từ Grafana Alloy).
  - **Prometheus:** `http://localhost:9090` (truy vấn `http_requests_total`, `alerts.yml`, `recording-rules.yml`).
  - **Swagger UI:** `http://localhost:8000/docs`.

---

## 8. 5 Con số chốt hạ cần nhớ khi trả lời Q&A

| Hạng mục | Con số thực tế đã kiểm chứng |
| :--- | :--- |
| **Kiểm thử & Độ phủ** | **126/127 PASS** (110/110 chức năng & hợp đồng trên 4 tầng + 16/17 OWASP); Backend **> 93% Lines**, AI Service **77–79% Line + Branch**. |
| **Hiệu năng k6 (5 VU)** | `1,812/1,812` checks (**100%**), `p50 = 11 ms`, **`p95 = 22 ms`**, `12.05 req/s`, `0.00%` lỗi. |
| **Hiệu năng Locust** | `run150`: `15,586` req, `42.49 req/s` (`0.05%` lỗi, `p95 = 660 ms`); `step500`: `30,927` req, `54.58 req/s` (`1.67%` lỗi, `p95 = 900 ms`). |
| **Bảo mật (OWASP)** | `16/17` manual OWASP, `9/9` Docker HTTP, nâng `drizzle-orm 0.45.4` → **0 lỗ hổng production**. |
| **Vòng đời API** | `/api/v1` + `X-API-Version-Served: 1`, `@Deprecated(sunsetDate, successor)` trả `Deprecation`/`Sunset`/`Link` và chặn **`410 Gone`**. |
