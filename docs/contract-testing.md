# Kiểm thử đa tầng và hợp đồng

## Bốn mục

| Mục | Cách thực hiện |
| --- | --- |
| Tháp kiểm thử | Unit/Service qua `test:unit`, Integration/Component qua `test:integration`, Contract qua `test:contract` và `verify:pact`, E2E/System qua `test:system`. |
| Schema validation | AJV đọc trực tiếp `docs/openapi.yaml`. Test kiểm tra response HTTP của các endpoint hệ thống và response service của luồng review khi có PostgreSQL thử nghiệm. |
| OpenAPI-first & Lint | Sửa `docs/openapi.yaml` trước khi thay đổi hợp đồng. Swagger Parser kiểm tra đặc tả, Spectral kiểm tra quy tắc chuẩn và quy tắc tùy chỉnh trong `.spectral.yaml`. CI chạy cả hai. |
| Consumer-driven contract | Pact chạy consumer thật `HttpAiClient` với mock server, sau đó xác minh hợp đồng với HTTP handler thật của AI service dùng mô hình giả xác định. |

Schema của các endpoint hệ thống và các response review được kiểm tra có quy tắc từ chối trường ngoài khai báo. Danh sách review hỗ trợ chọn trường nên từng phần tử không bắt buộc chứa mọi trường. Phạm vi tự động hiện gồm các endpoint hệ thống, ingest và danh sách review, cùng một tương tác phân tích AI. Các endpoint còn lại cần thêm ca hợp đồng khi mở rộng phạm vi.

Swagger UI tại `/docs` vẫn được NestJS sinh từ mã. Đặc tả YAML là nguồn chuẩn cho quy trình hợp đồng và lint trong CI.

## Chạy tại máy

Từ thư mục `backend`

```powershell
npm ci
npm run validate:openapi
npm run lint:openapi
npm run test:unit
npm run test:integration
npm run test:contract
```

Để chạy E2E, cấu hình PostgreSQL, Redis và các biến môi trường theo CI, chạy migration rồi dùng `npm run test:system`. Các test PostgreSQL mới chỉ chạy khi có `TEST_DATABASE_URL` trỏ đến cơ sở dữ liệu thử nghiệm.

## Xác minh Pact

`npm run test:contract` tạo file Pact trong `backend/pacts`. Sau đó cài thư viện Python của AI service và chạy `npm run verify:pact`. Lệnh tự mở và đóng HTTP server thử nghiệm. Có thể đặt `PYTHON` thành đường dẫn Python phù hợp. Ví dụ trên Windows từ `backend`

```powershell
py -3.11 -m venv .contract-venv
$env:PYTHON = (Resolve-Path .\.contract-venv\Scripts\python.exe).Path
& $env:PYTHON -m pip install torch --index-url https://download.pytorch.org/whl/cpu
& $env:PYTHON -m pip install numpy transformers==5.20.2 fastapi uvicorn prometheus-client
npm run verify:pact
Remove-Item Env:PYTHON
```

Pact kiểm tra khả năng trao đổi dữ liệu với mô hình giả. Việc đánh giá chất lượng mô hình thật nằm trong quy trình đánh giá AI riêng. CI cài các thư viện Python và chạy xác minh trong job `contracts`.

## Pre-commit

Từ `backend` chạy `npm run hooks:install` để bật hook của repository. Hook chạy kiểm tra OpenAPI và Spectral trước mỗi commit. CI vẫn chạy các bước này khi hook chưa được cài trên máy.

## Extension và backend

Extension dùng kiểu sinh từ OpenAPI và bộ kiểm tra response tạo sẵn từ cùng đặc tả. Sau khi sửa YAML, chạy từ `extension`

```powershell
npm ci
npm run contracts:generate
npm run test:contracts
npm run lint
npm run build
```

Từ `backend`, tạo và xác minh Pact với PostgreSQL, Redis thử nghiệm. Đặt `TEST_DATABASE_URL` và `REDIS_URL` cho môi trường thử, cùng `JWT_SECRET` cho ứng dụng thử.

```powershell
npm run test:extension-pact
npm run verify:extension-pact
```

Pact kiểm tra gửi review, tạo phân tích, lấy kết quả, chat và lấy hồ sơ gợi ý. Backend tạo schema PostgreSQL riêng cho lần xác minh và xóa sau khi chạy. Dịch vụ AI được giả lập trong ca chat. CI kiểm tra mã sinh và chạy cả phía consumer lẫn provider.
