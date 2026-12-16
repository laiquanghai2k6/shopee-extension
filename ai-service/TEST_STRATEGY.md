# Chiến lược kiểm thử `ai-service`

Tài liệu này mô tả các lớp kiểm thử của dịch vụ AI: test tự động cho logic và API, đánh giá chất lượng từng mô hình trên dữ liệu gán nhãn, và kiểm tra thủ công với các dịch vụ thật. Các lớp này trả lời những câu hỏi khác nhau nên kết quả cần được báo cáo riêng.

## Tóm tắt

`ai-service` hiện dùng `unittest` để kiểm tra các hàm xử lý, quy tắc nghiệp vụ và hợp đồng của các handler API. Bộ test thay một số mô hình nặng, encoder và Ollama bằng mô hình giả hoặc phản hồi cố định. Nhờ vậy, test tự động tập trung vào việc service xử lý dữ liệu và lỗi đúng cách; nó không đo độ chính xác của checkpoint thật.

Chất lượng mô hình được đánh giá bằng các script và tập dữ liệu riêng cho sentiment, aspects, review relevance, review risk và chat. Một số nhãn là nhãn yếu hoặc do luật sinh; benchmark gán nhãn tay có giá trị hơn để đánh giá chất lượng, nhưng cần ghi rõ nguồn và hạn chế của tập dữ liệu.

| Lớp | Câu hỏi được trả lời | Cách chạy / bằng chứng |
| --- | --- | --- |
| Test tự động | Logic, xác thực đầu vào, nhánh lỗi và định dạng phản hồi có đúng không? | `unittest` trong `ai-service/test_*.py` |
| Đánh giá mô hình | Dự đoán có khớp với nhãn đánh giá không? | Script `scripts/eval_*.py`, quy trình annotation và script train/evaluate theo tác vụ |
| Kiểm tra tích hợp thật | Container, checkpoint, encoder và Ollama có hoạt động cùng nhau không? | Docker Compose, endpoint `/health`, extension và câu hỏi thử có/không có bằng chứng |

## 1. Test tự động

Các bài test nằm trực tiếp trong `ai-service`. Phần lớn là test đơn vị. `test_server.py` cũng kiểm tra handler của các endpoint, nhưng gọi hàm trực tiếp với request giả; nó không khởi chạy FastAPI server và không gửi HTTP qua mạng.

### `test_server.py` — khởi tạo model, phân tích review và API

Kiểm tra:

- `load_model()` từ chối thiếu `AI_SERVICE_TOKEN`, manifest `dataset.json`, trọng số hoặc cấu hình số nhãn không đúng; đồng thời xác nhận model được đưa vào chế độ đánh giá.
- `analyse()` từ chối payload sai kiểu, trường sai kiểu/giá trị và vượt giới hạn review hoặc tiêu đề; kiểm tra đúng trường hợp nằm ngay ở giới hạn cho phép.
- Các nhánh sentiment `positive`, `negative`, `neutral`, `mixed`, `unknown`; bỏ review rỗng hoặc thiếu nội dung; đưa kết quả aspect, review risk, relevance và taste vào báo cáo khi các mô hình tương ứng sẵn sàng.
- Nếu một mô hình phụ như relevance phát sinh exception, phân tích chính vẫn hoàn tất và không trả phần kết quả bị lỗi.
- Các handler `/health`, `/analyse`, `/chat`: xác thực Bearer token, giới hạn kích thước body, JSON sai, payload không hợp lệ và nhánh thành công.

Test dùng `FakeSentimentModel`, tokenizer giả, request giả và mock cho các model phụ. Các xác suất sentiment được định trước để kiểm tra cách service chọn nhãn. Cách này không kiểm tra tokenizer hay dự đoán thật của checkpoint Transformer.

### `test_review_chat.py` — truy xuất, trả lời và dẫn chứng

Đây là nhóm test nghiệp vụ lớn nhất. Các trường hợp kiểm tra gồm:

- Truy xuất bằng từ khóa khi không dùng được tìm kiếm ngữ nghĩa; loại nội dung trùng; không tìm thấy bằng chứng thì từ chối kết luận.
- Giữ lại các review đã truy xuất nếu sinh câu trả lời không thành công; chỉ xuất review được dẫn chứng và mã nguồn tương ứng.
- Trả lời câu hỏi thống kê, câu hỏi tiếp nối, câu hỏi về vị/đặc tính sản phẩm và trường hợp áp dụng sai ngữ cảnh sản phẩm.
- Tách biệt bằng chứng từ review với thông tin listing sản phẩm; không để thông tin listing ghi đè số liệu review.
- Không cho LLM đưa mã review, số liệu hoặc trích dẫn nằm ngoài nguồn đã truy xuất; không biến trải nghiệm bảo hành cá nhân thành chính sách chính thức.
- Loại quảng cáo khỏi truy xuất, giữ phạm vi corpus đúng với lượt phân tích và xử lý câu hỏi thiếu hoặc mơ hồ bằng câu trả lời thận trọng.

Trong các ca gọi mô hình, test thay lời gọi Ollama bằng phản hồi JSON cố định. Do đó, test kiểm tra parser, kiểm tra claim và lọc citation sau khi nhận phản hồi; không chấm chất lượng văn bản mà Qwen/Ollama thật sinh ra.

### `test_review_relevance.py` — lọc review không liên quan

Kiểm tra các ví dụ quảng cáo/off-topic, nội dung thuộc sản phẩm khác và tin nhắn đặt hàng; đồng thời kiểm tra các review trải nghiệm thật không bị loại chỉ vì câu ngắn, nhắc bảo hành hoặc có từ ngữ dễ gây nhầm. Có ca dùng tiêu đề sản phẩm để xác định mismatch.

Đây là test luật trên một số ví dụ có chủ đích, không phải phép đo precision/recall trên toàn bộ tập review.

### `test_review_risk.py` — tín hiệu review cần xem xét

Kiểm tra embedding văn bản dạng hashing và sigmoid, phát hiện nội dung trùng/gần trùng, câu chung chung và burst review, tạo nhãn yếu, đọc artifact của mô hình logistic/LightGBM, kiểm tra schema và tổng hợp điểm/cờ cảnh báo.

Nhãn yếu ở đây kiểm tra sự nhất quán của luật tạo nhãn; không chứng minh review bị gắn cờ là giả. Muốn đo khả năng nhận diện dấu hiệu đáng ngờ cần đối chiếu với nhãn do người đánh giá gán độc lập.

### `test_aspects.py` — mô hình aspect baseline

Kiểm tra trích xuất unigram, bigram và character n-gram; vector hóa; fit/rank/predict baseline; lưu rồi đọc lại model; tổng hợp số đếm và ví dụ evidence cho từng aspect. Đây là test baseline và hợp đồng dữ liệu, không đánh giá checkpoint Transformer aspect trên test corpus.

### `test_report_details.py` — chi tiết báo cáo và cảnh báo

Kiểm tra phân biệt review chưa có trải nghiệm với review có phản hồi thực tế; gom bản sao review nhưng chọn nội dung mẫu không trùng; hiển thị ví dụ lệch giữa rating và nội dung; chỉ thêm aspect “hương vị” cho sản phẩm thực phẩm phù hợp.

## 2. Chạy test tự động

Chạy từ thư mục gốc của repository:

```powershell
python -m unittest discover -s ai-service -p "test*.py" -v
```

Có thể chạy riêng một nhóm:

```powershell
python -m unittest discover -s ai-service -p "test_review_chat.py" -v
python -m unittest discover -s ai-service -p "test_server.py" -v
```

`ai-service/test.py` là script in thống kê dữ liệu huấn luyện, không phải bộ test nghiệp vụ. Test suite có thể tạo stub cho một số thư viện ML/ASGI nếu môi trường Python thiếu chúng; điều đó giúp chạy test logic nhẹ hơn nhưng cũng có nghĩa môi trường test không xác nhận việc cài đặt và khởi động đầy đủ của container production.

## 3. Đánh giá chất lượng mô hình

Không gộp mọi tác vụ AI vào một điểm accuracy. Mỗi tác vụ có nhãn, đơn vị đánh giá và rủi ro sai khác nhau.

### Sentiment

- `scripts/eval_sentiment.py` chạy checkpoint sentiment trên test split giữ lại từ dữ liệu Shopee, báo macro-F1, accuracy, F1 theo ba lớp và confusion matrix; lưu một số ca phân loại sai để xem lại.
- Nhãn trong split huấn luyện/test được suy từ rating sao. Đây là nhãn yếu: rating 5 sao không luôn có nghĩa phần văn bản tích cực, nên điểm số trên split này không thay thế đánh giá bằng người đọc.
- `scripts/annotation_workflow.py` hỗ trợ xuất review để gán nhãn tay và đánh giá sau khi điền `manual_sentiment` cùng nhãn aspect. Benchmark README ghi tập sentiment/aspect có 300 review gán nhãn.

Lệnh đánh giá checkpoint sentiment:

```powershell
python ai-service/scripts/eval_sentiment.py
```

### Aspect

`scripts/train_aspects.py` huấn luyện và chọn ngưỡng trên validation rồi báo F1 phát hiện lượt nhắc tới aspect và macro-F1 sentiment theo aspect. Có baseline Naive Bayes và tùy chọn Transformer. Tài liệu dữ liệu ghi 600 mẫu train và 300 mẫu test; validation được lấy từ sản phẩm trong train, còn test là review khác thuộc các sản phẩm đã thấy. Vì vậy, điểm trên tập này chưa chứng minh tổng quát hóa sang sản phẩm mới.

### Review risk

`scripts/train_review_risk.py` có các bước `train`, `export`, `evaluate`. Mô hình train ban đầu dựa trên nhãn yếu và chia theo sản phẩm. Đánh giá nhãn tay dùng `shopee_review_risk_test.csv`, phân biệt `suspicious`, `no_clear_signal`, `uncertain`; báo cáo so mô hình với luật trên cùng tín hiệu.

Nhãn `suspicious` chỉ có nghĩa là có dấu hiệu cần kiểm tra, không khẳng định review giả. Tài liệu benchmark đề nghị xem confusion matrix, precision, recall, F1, số lượng từng lớp và khoảng tin cậy; đặc biệt không dựa riêng vào accuracy cho lớp hiếm.

### Review relevance

Relevance có 780 nhãn tay `relevant`, `generic`, `off_topic` trong dữ liệu benchmark. `scripts/train_relevance.py` đánh giá theo cross-validation/split và cohort. `scripts/audit_relevance.py` hỗ trợ chấm/audit các sản phẩm chưa thấy, rồi đánh giá nhãn thủ công. Đây là bằng chứng phù hợp hơn một vài ví dụ luật trong unit test, nhưng vẫn cần báo rõ tập nào đã dùng trong chọn ngưỡng hoặc phát triển model.

### Chat hỏi đáp có dẫn chứng

`data/annotations/chat_test_manual.csv` là phiếu 91 tình huống xuất từ chat validation. Phiếu có câu hỏi, review bằng chứng, claim yếu để tham khảo, trạng thái gán tay và claim chuẩn kèm ID review. Chạy exporter khi cần tạo phiếu mới và chưa có phiếu đích:

```powershell
python ai-service/scripts/export_chat_benchmark.py
```

Các trạng thái nhãn là `answerable`, `insufficient`, `ambiguous`. Claim chuẩn phải được hỗ trợ trực tiếp bởi review được dẫn. Bộ tình huống ban đầu được sinh từ validation, vì vậy sau khi gán nhãn nó hữu ích cho kiểm thử/dev nhưng chưa phải benchmark cuối độc lập nếu validation từng được dùng để tinh chỉnh hoặc chọn model. Benchmark cuối nên dùng sản phẩm mới chưa có trong train/validation.

QLoRA training script ghi validation loss (`eval_results.json`); loss chỉ đo mức khớp với template hội thoại. Nó không đo độ đúng thực tế, chất lượng retrieval hoặc độ trung thành của câu trả lời với review. Cần chấm các câu hỏi gán nhãn tay riêng.

Tài liệu benchmark theo từng tác vụ: [`data/benchmark/README.md`](data/benchmark/README.md).

## 4. Kiểm tra tích hợp với model và dịch vụ thật

Unit test không khởi tạo checkpoint phát hành, FAISS/E5 embedding production hay Ollama server thật. Trước khi phát hành model/cấu hình mới, nên kiểm tra toàn luồng theo hướng dẫn trong [`README.md`](README.md):

1. Khởi động `ai-service`, backend và worker bằng Docker Compose; xác nhận `/health` báo các model cần thiết đã được nạp.
2. Tạo lượt phân tích review thật từ extension hoặc gọi luồng hiện có; xác nhận kết quả sentiment, aspects, warning và mẫu review được lưu/hiển thị.
3. Thử chat với câu hỏi có bằng chứng và câu hỏi không có bằng chứng; kiểm tra mã review trích dẫn, câu trả lời từ chối suy diễn, và hành vi khi Ollama thiếu model/bận/hết thời gian.
4. Xem log request và Prometheus metrics của AI service. Log ghi route, status, request ID và thời gian; `/metrics` theo dõi số request, độ trễ và số review xử lý.

Đây là kiểm tra thủ công/integration; hiện chưa có bộ E2E tự động chạy container AI cùng checkpoint và Ollama thật. Kịch bản k6 trong `tests/performance` hiện nhắm vào backend `/reviews/ingest` và API đọc review, không phải phép đo tải hay độ trễ trực tiếp của suy luận `ai-service`.

## 5. Giới hạn hiện tại và cách đọc kết quả

- Test giả lập chứng minh code xử lý các đầu vào/đầu ra được định trước đúng như kỳ vọng; không đo độ chính xác hay độ ổn định của model thật.
- Test handler API gọi trực tiếp hàm với request giả. Chúng không chứng minh routing, serialization, startup/lifespan, network timeout hay cấu hình Docker hoạt động trên môi trường chạy thật.
- Tập sentiment yếu dựa trên sao; các nhãn yếu review risk phản ánh luật; benchmark chat hiện được sinh từ validation. Báo cáo cần nêu nguồn nhãn và tránh diễn giải các điểm số này thành độ chính xác ngoài đời.
- Test review relevance là ví dụ luật có chủ đích; cần đánh giá theo tập nhãn tay để ước lượng lỗi bỏ sót và loại nhầm.
- Không có một điểm số chung cho toàn bộ AI service. Báo cáo riêng macro-F1/confusion matrix cho sentiment, mention-F1 và macro-F1 cho aspects, precision/recall/F1 theo lớp cho risk/relevance, và mức độ hỗ trợ của citation cho chat.
- Bộ test hiện không đo tải model AI. Khi đo hiệu năng AI, cần một benchmark riêng chạy trên cấu hình phần cứng và model phát hành, ghi latency p50/p95, lỗi/timeouts, throughput, kích thước batch và mức sử dụng CPU/GPU/bộ nhớ.

## 6. Ma trận test khi chuẩn bị phát hành

| Giai đoạn | Việc cần xác nhận | Bằng chứng |
| --- | --- | --- |
| Thay đổi code | Unit tests liên quan pass; validation và nhánh fallback không hồi quy | Kết quả `unittest`, tên test và commit |
| Thay đổi checkpoint | Đánh giá trên holdout phù hợp; kiểm tra confusion/error cases; xác nhận manifest/checkpoint | Metric theo tác vụ, hash dữ liệu, phiên bản checkpoint |
| Thay đổi retrieval/chat | Chấm bộ câu hỏi có/thiếu bằng chứng; citation trỏ về đúng nguồn; đo trường hợp ambiguous | Phiếu chat có nhãn tay và ghi chú lỗi |
| Đóng gói/phát hành | Container khởi động, `/health` đúng, `/analyse` và `/chat` chạy với model thật | Log, phản hồi API, cấu hình Compose |
| Theo dõi sau triển khai | Quan sát latency, HTTP status, request count và số review xử lý | `/metrics`, dashboard/log Prometheus/Grafana |

Các hàng trong bảng là ma trận đề xuất để đọc và bổ sung bằng chứng theo release; chúng không khẳng định toàn bộ bước hiện đã được tự động hóa.
