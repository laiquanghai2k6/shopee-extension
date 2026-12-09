# Shopee Review Analyzer

Tiện ích Chrome phân tích đánh giá Shopee và cho phép hỏi đáp dựa trên thông tin sản phẩm và mẫu review. PostgreSQL lưu dữ liệu, BullMQ giao job cho Worker, AI Service chạy phân tích trên máy và Ollama trên máy host chạy chatbot.

Bộ model đã huấn luyện sẵn. Hugging Face chỉ phân phối trọng số lúc cài đặt. Phân tích, embedding và chatbot đều chạy local. Các thành viên dùng bản phát hành này không cần train hoặc fine-tune lại.

## 1. Chuẩn bị trên Windows

- Git, Python 3.11 trở lên có `pip` và `venv`, Node.js 24 có npm và Google Chrome.
- Docker Desktop với Docker Compose v2 trở lên và Linux containers. Mở Docker Desktop trước khi setup.
- Ollama for Windows. Mở Ollama từ Start Menu hoặc chạy `ollama serve` trong terminal riêng. Mặc định Ollama nghe cổng 11434.
- Dung lượng trống cho khoảng 2,6 GB file model, bản import GGUF của Ollama và các Docker image.

Clone lần đầu hoặc cập nhật bản đã có từ thư mục dự án.

```powershell
git clone https://github.com/laiquanghai2k6/shopee-extension.git spe-extension
cd spe-extension
```

```powershell
git pull origin main
```

## 2. Build và cài extension

Từ thư mục gốc, build cả hai extension.

```powershell
npm.cmd --prefix extension ci
npm.cmd --prefix extension run build
```

Mở `chrome://extensions`, bật **Developer mode**, chọn **Load unpacked** rồi mở **`extension/dist`**. Chép ID 32 ký tự của extension phân tích. Nếu cần tiện ích thu thập riêng, cũng load **`collector/dist`** và chép ID tương ứng. Sau mỗi lần build, bấm **Reload** cho các tiện ích rồi tải lại tab Shopee.

## 3. Cấu hình môi trường

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

| Biến trong `.env` ở gốc | Giá trị |
| --- | --- |
| `POSTGRES_PASSWORD` | Mật khẩu PostgreSQL. Nếu đã có volume, giữ mật khẩu của database hiện tại. |
| `JWT_SECRET` | Chuỗi bí mật ngẫu nhiên, tối thiểu 32 ký tự. |
| `AI_SERVICE_TOKEN` | Chuỗi bí mật riêng cho Backend, Worker và AI Service. Compose cấp cùng giá trị cho cả ba. |
| `EXTENSION_ID` | ID của `extension/dist` trong Chrome. |
| `COLLECTOR_EXTENSION_ID` | ID của `collector/dist` nếu dùng tiện ích thu thập. |
| `GOOGLE_CLIENT_ID` | Để trống khi dùng email và mật khẩu. Để bật Google OAuth, tạo OAuth client loại Chrome Extension cho đúng ID, điền client ID ở đây và đặt cùng giá trị cho `VITE_GOOGLE_CLIENT_ID` trong `extension/.env.local` trước khi build lại. |
| `ASPECT_MODEL`, `RELEVANCE_SUGGESTIONS` | Giữ `transformer` và `1` để nạp đủ các model đã train. |
| `CHAT_OLLAMA_URL`, `CHAT_OLLAMA_MODEL` | Giữ `http://host.docker.internal:11434` và `shopee-review-qwen`. Nếu đổi cổng Ollama trên host, đổi cổng ở URL này. |

Nếu giá trị trong `.env` chứa dấu `$`, có thể đặt toàn bộ giá trị trong nháy đơn để Compose đọc nguyên văn. Nếu đổi địa chỉ Backend, sao chép `extension/.env.example` thành `extension/.env.local`, sửa `VITE_API_BASE_URL` và build lại. Giữ `.env` và token ở máy cá nhân.

## 4. Cài model và chạy dự án

```powershell
.\ai-service\setup.ps1
docker compose up -d --build
```

Nếu PowerShell chặn chạy script, dùng `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ai-service\setup.ps1` trong terminal hiện tại.

Setup xác minh từng file theo SHA-256, tải file còn thiếu hoặc sai phiên bản và giữ bản model cũ trong `ai-service/models/.previous/` nếu phải thay thế. Sau đó script đăng ký GGUF vào Ollama khi cần và gọi thử chatbot. Nếu bị ngắt mạng, chạy lại cùng lệnh. Bộ cài dùng cache tải dang dở của Hugging Face để tiếp tục.

| Thành phần | File hoặc thư mục chạy thực tế |
| --- | --- |
| Sentiment | `ai-service/models/sentiment-17427/` |
| Aspect Transformer | `ai-service/models/aspects/transformer.safetensors` |
| Review risk | `ai-service/models/review-risk/model.json` |
| Relevance | `ai-service/models/relevance-e5-review-embedding/model.json` |
| Embedding E5 | `ai-service/models/multilingual-e5-small/` từ `intfloat/multilingual-e5-small` |
| Chatbot | `chat-qwen25-q4.gguf` và `Chat.Modelfile` trong `ai-service/models/`, import với tên `shopee-review-qwen` |

### Nếu Hugging Face yêu cầu đăng nhập

Với repo Public, có thể chạy setup trực tiếp. Với repo Private, tài khoản của bạn cần có quyền đọc [shopee-review-models](https://huggingface.co/laiquanghaijkl/shopee-review-models). Tạo token chỉ có quyền đọc và dùng CLI Hugging Face để đăng nhập. Nếu chưa có CLI, chạy các lệnh sau từ thư mục gốc.

```powershell
if (!(Test-Path .\ai-service\.setup-venv\Scripts\python.exe)) { python -m venv .\ai-service\.setup-venv }
.\ai-service\.setup-venv\Scripts\python.exe -m pip install 'huggingface_hub>=1.0,<2'
.\ai-service\.setup-venv\Scripts\hf.exe auth login
.\ai-service\setup.ps1
docker compose up -d --build
```

Nếu máy chỉ có Python Launcher, thay `python` bằng `py -3`. Có thể cấp token bằng biến môi trường `HF_TOKEN` của phiên PowerShell. Giữ token khỏi source, `.env` dự án và tham số dòng lệnh.

## 5. Kiểm tra nhanh

Chạy từ thư mục gốc.

```powershell
docker compose config --quiet
docker compose ps
docker compose logs --tail 80 ai-service worker
Invoke-RestMethod http://localhost:8000/readyz
ollama show shopee-review-qwen
docker compose exec ai-service python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:9000/health').read().decode())"
docker compose exec ai-service python -c "import os, urllib.request; print(urllib.request.urlopen(os.environ['CHAT_OLLAMA_URL'] + '/api/version', timeout=5).read().decode())"
docker compose exec worker node -e "fetch('http://ai-service:9000/health').then(async r=>{if(!r.ok) process.exitCode=1; console.log(await r.text())}).catch(e=>{console.error(e);process.exitCode=1})"
```

Endpoint `/health` cần có `status: ok`, aspect là `AspectTransformer`, ba cờ `review_risk`, `relevance`, `embedding` đều `true` và `ollama_model` là `shopee-review-qwen`. Lệnh kiểm tra `/api/version` xác nhận container kết nối được Ollama. Worker dùng `http://ai-service:9000/analyse` và tự khởi động khi Backend và AI Service đạt health check.

Để kiểm tra toàn luồng, đăng ký hoặc đăng nhập trong popup, mở một sản phẩm có review trên Shopee, nhập **Tổng số review** (1–5.000), bấm **Phân tích sản phẩm** rồi mở báo cáo khi job hoàn tất. Tiện ích chia chỉ tiêu ban đầu cho 5 mức sao và bù từ các mức sao còn review nếu có nhóm thiếu. Báo cáo hiển thị số yêu cầu, số thu thập thực tế và số AI phân tích. Thử hỏi **“Khách nhận xét thế nào về chất lượng và đóng gói?”** trong popup. Mẫu được lưu vào PostgreSQL theo lô tối đa 50. Tiện ích thu thập riêng ghi JSON vào `received/`.

## 6. Xử lý lỗi

| Hiện tượng | Cách xử lý |
| --- | --- |
| Hugging Face trả 401, 403 hoặc 404 | Kiểm tra quyền đọc repo, token hoặc đường dẫn file trên Hugging Face rồi chạy lại setup. |
| Download sai SHA-256 | Kiểm tra file đã upload có khớp bản phát hành trong `models.lock.json`. Nếu phát hành checkpoint mới, cập nhật lock cùng bộ checkpoint tương thích. |
| Docker Desktop không vào được Engine | Mở Docker Desktop và chạy `docker info` để xác nhận quyền truy cập. |
| Ollama chạy ở host nhưng container không kết nối được | Kiểm tra lệnh `/api/version` ở trên. Nếu cần, đặt biến `OLLAMA_HOST=0.0.0.0:11434` cho tiến trình Ollama rồi khởi động lại Ollama. Giới hạn quyền truy cập cổng bằng Windows Firewall. |
| AI Service unhealthy, Worker không chạy | Xem `docker compose logs --tail 80 ai-service worker`, chạy lại setup để kiểm tra file và chạy `docker compose restart ai-service` sau khi sửa model. Nếu thay cấu hình Compose hoặc `.env`, dùng `docker compose up -d`. |
| Không đăng nhập hoặc bị lỗi CORS | Kiểm tra ID extension trong `.env`, chạy `docker compose up -d backend worker` và reload extension. |
| Cổng PostgreSQL 5432 bị chiếm | Dừng dịch vụ đang chiếm cổng hoặc đổi cổng bên host trong mapping PostgreSQL. Worker và Backend tiếp tục dùng `postgres:5432` trong mạng Compose. |
| Job đang xử lý lâu | Xem log Worker và AI Service. Lần nạp model đầu hoặc mẫu review lớn trên CPU có thể cần thêm thời gian. |

Swagger ở `http://localhost:8000/docs`, Prometheus ở `http://localhost:9090` và Grafana ở `http://localhost:3000`. Xem [tài liệu hai extension](docs/two-extensions.md) và [tài liệu huấn luyện](ai-service/README.md) nếu cần phát triển tiếp.

## 7. Kiểm thử tự động (Automated Tests)

Chạy kiểm tra kiểu (lint) và bộ test đơn vị/tích hợp từ thư mục gốc:

```powershell
# Backend lint & unit/chat tests (Vitest)
npm.cmd --prefix backend run lint
npx.cmd --prefix backend vitest run test/core.test.ts test/analysis-chat.test.ts

# Backend E2E đầy đủ (cần PostgreSQL và Redis sẵn sàng)
npm.cmd --prefix backend test

# Extension lint & build
npm.cmd --prefix extension run lint
npm.cmd --prefix extension run build

# AI Service unit tests (25 tests — không cần nạp model nặng)
python -m unittest discover -s ai-service -p "test_*.py" -v
```

Ngoài ra, có thể import bộ Postman Collection tại `docs/postman/Shopee-Review-Analyzer.postman_collection.json` (hoặc `docs/openapi.yaml`) để kiểm thử API trực tiếp.

## 8. Phương án demo dự phòng (Fallback Demo Plan)

- **Khi mất mạng hoặc Shopee thay đổi/chặn XHR:** Chạy toàn bộ luồng trên dữ liệu đã seed sẵn (`docker compose exec backend node dist/seed.js`) hoặc đẩy batch review mẫu trực tiếp qua Swagger UI (`http://localhost:8000/docs`) / Postman Collection trên Docker local — không phụ thuộc kết nối Shopee.
- **Khi Ollama trên máy host chưa bật hoặc quá tải:** `ai-service` tự động chuyển sang chế độ fallback trích xuất thống kê và tối đa 4 trích đoạn review kèm mã dẫn chứng từ FAISS/từ khóa, bảo đảm API `POST /api/v1/analyses/{id}/chat` vẫn phản hồi ổn định.
- **Khi cần khôi phục dữ liệu mẫu sạch:** Chạy `docker compose exec backend node dist/seed.js` để nạp lại sản phẩm và review mẫu chuẩn.
