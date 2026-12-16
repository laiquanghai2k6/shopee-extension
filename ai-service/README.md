# AI Service Shopee Review Analyzer

Cài đặt để sử dụng extension theo [README chính](../README.md). Lệnh `ai-service/setup.ps1` tải bộ checkpoint đã phát hành, cài chatbot Ollama và kiểm tra model. Tài liệu bên dưới ghi lại quy trình huấn luyện và xuất bản checkpoint khi phát triển model.

## Theo dõi metric

AI service xuất Prometheus metrics tại `/metrics` trong mạng Docker Compose. Prometheus scrape service này cùng backend; sau khi cập nhật image/cấu hình, chạy `docker compose up -d --build ai-service prometheus`. Kiểm tra target `ai-service` ở `http://localhost:9090/targets`.

Để xem thời gian của từng request, chạy `docker compose logs -f ai-service`. Mỗi request tạo một dòng JSON `ai_http_request` với `request_id`, `route`, `status` và `duration_ms`; `/metrics` scrape không được ghi thành request.

Để xem log container trong Grafana, Alloy đọc stdout/stderr của các container `ai-service` và `backend` rồi chuyển log sang Loki; Grafana tự nhận datasource Loki. Sau khi khởi động bằng `docker compose up -d ai-service backend loki alloy grafana`, mở **Explore** ở `http://localhost:3000`, chọn datasource **Loki** và chạy:

```logql
{service="ai-service"} | json | event="ai_http_request"
```

Mở một dòng log để xem `route`, `status`, `request_id` và `duration_ms`; log khởi động và lỗi trong stdout/stderr cũng được thu thập. Alloy chỉ theo dõi hai container backend và AI service. Loki lưu log vào volume `loki_data`.

Log request backend cũng được gửi vào Loki. Trong Grafana, dùng truy vấn này để xem riêng backend:

```logql
{service="backend"} | json | event="backend_http_request"
```

- `ai_http_requests_total`: số request, phân theo method, route và HTTP status.
- `ai_http_request_duration_seconds`: histogram thời gian xử lý request.
- `ai_reviews_processed_total`: tổng số review được phân tích thành công.
- Các metric `process_*`, `python_*`: tài nguyên tiến trình và runtime Python do Prometheus client cung cấp.

Ví dụ truy vấn trong Prometheus hoặc panel Grafana:

```promql
sum by (route, status) (rate(ai_http_requests_total[5m]))
```

```promql
histogram_quantile(0.95, sum by (le, route) (rate(ai_http_request_duration_seconds_bucket[5m])))
```

## Dữ liệu huấn luyện

Nguồn dữ liệu huấn luyện cảm xúc là `data/clean/shopee.jsonl`. Tạo/cập nhật file này từ các JSON mà collector lưu trong `received/`:

```powershell
python ai-service/scripts/prepare_shopee.py
python ai-service/scripts/train_sentiment.py
python ai-service/scripts/eval_sentiment.py
```

Có thể chạy lệnh từ thư mục gốc. Nhãn yếu suy từ số sao: 1–2 = tiêu cực (0), 3 = trung tính (1), 4–5 = tích cực (2). Script chia phân tầng 80% train, 10% validation, 10% test với seed 42; class weights chỉ tính từ train. Kết quả được ghi vào `ai-service/models/sentiment-17427/`, đúng thư mục Compose đang nạp, kèm `dataset.json` chứa SHA-256 của file đầu vào. Nếu file Shopee thay đổi, hãy train lại trước khi đánh giá.

Model dùng checkpoint nền `xlm-roberta-base` của Transformers; checkpoint nền có thể được tải từ model hub nếu chưa có trong cache. **Dữ liệu fine-tune chỉ lấy từ file Shopee cục bộ.** Chạy `train_sentiment.py` để cập nhật checkpoint từ dữ liệu Shopee mới.

## Phân tích theo khía cạnh

Hai CSV trong `data/annotations/` cung cấp 600 mẫu huấn luyện và 300 mẫu test cho giá, chất lượng, giao hàng, đóng gói và shop. Validation lấy từ các sản phẩm trong tập train. Tập test chỉ dùng để chấm kết quả, gồm các review khác từ những sản phẩm đã có trong dữ liệu train.

```powershell
python ai-service/scripts/train_aspects.py
python ai-service/scripts/train_aspects.py --model transformer
```

Lệnh đầu huấn luyện baseline Naive Bayes trên đặc trưng TF-IDF và chọn ngưỡng phát hiện khía cạnh theo validation. Lệnh này chỉ cần thư viện chuẩn Python. Lệnh thứ hai dùng môi trường Python đã chạy đánh giá sentiment để fine-tune tầng encoder cuối và các đầu phân loại khía cạnh từ checkpoint sentiment cục bộ. Hai lệnh in F1 phát hiện lượt đề cập và macro-F1 cảm xúc theo từng khía cạnh, đồng thời ghi chi tiết vào `ai-service/models/aspects/*-metrics.json`. Macro-F1 cảm xúc lấy trung bình các nhãn cảm xúc có mẫu trong tập đánh giá, tính cả lượt đề cập bị bỏ sót và dự đoán nhầm.

Docker Compose mặc định dùng checkpoint Transformer. Khi thử baseline trong môi trường phát triển, tạo `baseline.json` rồi đặt `ASPECT_MODEL=baseline` trong `.env`. Chạy `docker compose up --build -d ai-service backend worker`, build hoặc reload extension và tạo lượt phân tích mới. Popup hiển thị số review tích cực, trung tính và tiêu cực kèm ví dụ theo từng khía cạnh. Cảnh báo review đáng ngờ hiện dùng luật, với các lý do đi kèm từng ví dụ.

## Xếp hạng review cần kiểm tra

```powershell
python ai-service/scripts/train_review_risk.py train
python ai-service/scripts/train_review_risk.py export
```

Script train từ các bản thu trong `received/` và chia train, validation, test theo sản phẩm. Hồi quy logistic dùng nhãn yếu, tín hiệu nội dung trùng hoặc gần trùng, độ dài, nhịp đăng cùng các đặc trưng số và biểu diễn văn bản bằng hashing. Khi đã cài LightGBM trong môi trường train, dùng `train --model lightgbm` để thay mô hình. Cả hai xuất `models/review-risk/model.json` để AI service đọc trực tiếp. `weak-metrics.json` đo mức khớp với nhãn tạo từ luật. Dữ liệu hiện có hỗ trợ đánh giá dấu hiệu cần kiểm tra. Việc xác minh review giả cần bằng chứng độc lập.

File `data/annotations/shopee_review_risk_test.csv` dành cho người đánh giá. Chỉ điền cột `label`. Dùng `suspicious` khi nội dung hoặc các cột ngữ cảnh cho thấy dấu hiệu đáng kiểm tra, `no_clear_signal` khi chưa thấy dấu hiệu rõ và `uncertain` khi thiếu ngữ cảnh để quyết định. `burst` đếm các review trong khoảng hai phút mỗi phía, gồm cả review đang xem. `peer` là nội dung gần nhất nếu có độ giống cao. Cùng thời điểm hoặc câu ngắn có thể xuất hiện tự nhiên. Sau khi điền, chạy `python ai-service/scripts/train_review_risk.py evaluate`. Báo cáo tách mẫu ngẫu nhiên và mẫu lấy thêm theo dấu hiệu, đồng thời so mô hình với luật dựa trên cùng tín hiệu.

Sau khi có `model.json`, chạy `docker compose up --build -d ai-service backend worker`, build và reload extension rồi tạo phân tích mới. Popup hiển thị số review được ưu tiên kiểm tra, điểm xếp hạng và lý do.

Lưu ý về đánh giá: dữ liệu hiện có 17.427 review từ 18 sản phẩm. Test chia ngẫu nhiên theo review, nên cùng sản phẩm có thể xuất hiện ở cả train và test. Điểm số trên test chưa chứng minh model tổng quát tốt trên sản phẩm chưa từng gặp. Nhãn suy từ số sao cũng có thể lệch với ý nghĩa của câu viết; dùng tập gán nhãn tay để kiểm tra sai lệch này.

Nếu `.venv` không chạy vì Python gốc đã bị gỡ, cài Python rồi tạo lại virtualenv và cài các gói `torch`, `transformers`, `datasets`, `accelerate`, `numpy`, `scikit-learn`. Không xóa môi trường cũ khi còn cần kiểm tra gói đã cài.

## Hỏi đáp trên review

Từ thư mục dự án, chạy:

```powershell
docker compose up -d --build ai-service backend worker
npm.cmd --prefix extension run build
```

Reload extension trong `chrome://extensions`, tải lại trang Shopee, bấm **Phân tích sản phẩm** rồi mở popup và thử **Hỏi về review**. Ví dụ “Đóng gói có chắc không?” hoặc “Tóm tắt review”.

BullMQ tiếp tục chạy phân tích bất đồng bộ qua `POST /analyse`. FastAPI trả kết quả và mẫu review hợp lệ để worker ghi vào bản ghi phân tích trong PostgreSQL. API `POST /api/v1/analyses/{id}/chat` kiểm tra JWT và quyền sở hữu trước khi gửi `question`, mẫu review và thống kê đã lưu sang `POST /chat` nội bộ. Mỗi câu hỏi dùng nội dung câu hỏi hiện tại.

AI service tái sử dụng embedding `multilingual-e5-small`. Mỗi mẫu review có một index FAISS trong bộ nhớ, dùng lại giữa các câu hỏi và xây lại khi cần. Khi chưa có index hoặc khi encoder bận, service tìm theo từ khóa. Hỏi đáp mặc định trả thống kê hoặc tối đa bốn trích đoạn, kèm mã review. Nếu Ollama thiếu model, bận, hết thời gian hoặc trả mã review ngoài tập dẫn chứng, service vẫn trả trích đoạn. Ngưỡng cosine E5 là 0,85 và cần đo trên bộ câu hỏi gán tay khi đánh giá chất lượng truy xuất.

### Fine-tune Qwen bằng QLoRA

Chạy từ thư mục gốc. Dùng môi trường Python riêng có PyTorch CUDA trên RTX 3050 hoặc trên máy GPU Linux/T4. Với VRAM 4 GB, chạy thử một bước ở 512 token trước.

```powershell
python ai-service/scripts/prepare_chat_data.py
python -m pip install -r ai-service/requirements-chat-train.txt
python ai-service/scripts/train_chat_qlora.py --data ai-service/data/clean/chat --output ai-service/models/chat-qwen25-smoke --max-length 512 --max-steps 1
python ai-service/scripts/train_chat_qlora.py --data ai-service/data/clean/chat --output ai-service/models/chat-qwen25 --max-length 768
```

Nếu bước thử 1.5B hết VRAM, dùng lại `--max-length 512` khi train đầy đủ, hoặc chạy cả hai lệnh với `--base Qwen/Qwen2.5-0.5B-Instruct`. Thư mục `data/clean/chat` có `train.jsonl` và `validation.jsonl`, chia theo sản phẩm. Các mẫu do template tạo để dạy cách trích dẫn và cách báo thiếu bằng chứng. `eval_results.json` đo loss trên tập validation theo template. Để đo chất lượng trả lời thực tế, dùng câu hỏi gán tay và chấm mức độ câu trả lời được review trích dẫn hỗ trợ.

### Xuất adapter thành GGUF khi phát hành model mới

Sau khi train xong, merge adapter trên CPU từ thư mục gốc của dự án trong môi trường Python đã dùng để train:

```powershell
python ai-service/scripts/merge_chat_adapter.py --adapter ai-service/models/chat-qwen25 --output ai-service/models/chat-qwen25-merged
```

Khi thư mục `chat-qwen25-merged` có `model.safetensors`, thử import và lượng tử hóa bằng Ollama:

```powershell
'FROM .' | Set-Content -Encoding ascii ai-service/models/chat-qwen25-merged/Modelfile
ollama create shopee-review-qwen --quantize q4_K_M -f ai-service/models/chat-qwen25-merged/Modelfile
ollama show shopee-review-qwen
```

Nếu Ollama báo không hỗ trợ import Safetensors, hoặc cần một file GGUF độc lập, tải mã chuyển đổi và bản Windows x64 CPU của llama.cpp vào thư mục models. Môi trường chuyển đổi riêng giữ nguyên các phiên bản Python package dùng khi train.

```powershell
$llamaTag = 'b13043'
$llamaSource = 'ai-service/models/llama.cpp'
$llamaBin = 'ai-service/models/llama-bin'
$llamaZip = "ai-service/models/llama-$llamaTag-bin-win-cpu-x64.zip"
if (!(Test-Path "$llamaSource/convert_hf_to_gguf.py")) {
    git clone --depth 1 --branch $llamaTag https://github.com/ggml-org/llama.cpp.git $llamaSource
}
if (!(Test-Path $llamaBin)) {
    Invoke-WebRequest "https://github.com/ggml-org/llama.cpp/releases/download/$llamaTag/llama-$llamaTag-bin-win-cpu-x64.zip" -OutFile $llamaZip
    Expand-Archive -LiteralPath $llamaZip -DestinationPath $llamaBin
}
$quantize = Get-ChildItem $llamaBin -Filter 'llama-quantize.exe' -File -Recurse | Select-Object -First 1
if (!$quantize) { throw 'Không tìm thấy llama-quantize.exe trong bản Windows x64 CPU.' }
python -m venv ai-service/models/gguf-venv
$ggufPython = 'ai-service/models/gguf-venv/Scripts/python.exe'
& $ggufPython -m pip install -r "$llamaSource/requirements/requirements-convert_hf_to_gguf.txt"
if ($LASTEXITCODE -ne 0) { throw 'Không cài được thư viện chuyển GGUF.' }
& $ggufPython "$llamaSource/convert_hf_to_gguf.py" ai-service/models/chat-qwen25-merged --outfile ai-service/models/chat-qwen25-f16.gguf --outtype f16
if ($LASTEXITCODE -ne 0) { throw 'Chuyển GGUF f16 thất bại.' }
& $quantize.FullName ai-service/models/chat-qwen25-f16.gguf ai-service/models/chat-qwen25-q4.gguf Q4_K_M
if ($LASTEXITCODE -ne 0) { throw 'Lượng tử hóa Q4_K_M thất bại.' }
'FROM ./chat-qwen25-q4.gguf' | Set-Content -Encoding ascii ai-service/models/Chat.Modelfile
ollama create shopee-review-qwen -f ai-service/models/Chat.Modelfile
ollama show shopee-review-qwen
```

Sau khi import, sao chép template hội thoại của Qwen gốc để Ollama truyền đúng các vai trò system, user và assistant vào model đã fine-tune:

```powershell
$ollamaUrl = 'http://127.0.0.1:11434'
$qwen = Invoke-RestMethod "$ollamaUrl/api/show" -Method Post -ContentType 'application/json' -Body '{"model":"qwen2.5:1.5b"}'
if (!$qwen.template.Contains('<|im_start|>')) { throw 'Không tìm thấy template ChatML của Qwen gốc.' }
$request = @{
    model = 'shopee-review-qwen'
    from = 'shopee-review-qwen'
    template = $qwen.template
    parameters = @{stop = @('<|im_start|>', '<|im_end|>')}
    stream = $false
} | ConvertTo-Json -Depth 6
Invoke-RestMethod "$ollamaUrl/api/create" -Method Post -ContentType 'application/json' -Body ([Text.Encoding]::UTF8.GetBytes($request))
```

Thử model với cả câu hỏi có dẫn chứng và câu hỏi thiếu dẫn chứng trước khi chuyển extension sang checkpoint mới. Đặt `CHAT_OLLAMA_MODEL=shopee-review-qwen` trong `.env` rồi chạy `docker compose up -d ai-service` khi sẵn sàng chuyển. Compose gọi Ollama trên máy host tại `http://host.docker.internal:11434`. Nếu container không kết nối được, đặt `OLLAMA_HOST=0.0.0.0:11434` trong môi trường Windows của Ollama, khởi động lại tiến trình và giới hạn cổng bằng tường lửa máy nếu cần. Review được Ollama xử lý trên máy host.
