# Gán nhãn tay review Shopee

## Review có liên quan đến sản phẩm

Mở `data/annotations/relevance_labels.csv` và chỉ điền cột `label`. Khi nhập CSV vào Excel, chọn UTF-8 và kiểu văn bản cho các cột ID. Đối chiếu tên, mô tả nếu có và link sản phẩm trong `relevance_products.csv` khi cần. Giữ trống những dòng chưa đủ ngữ cảnh để gán chắc chắn.

| Nhãn | Quy tắc gán |
| --- | --- |
| `relevant` | Có nhận xét về sản phẩm đang xem. Giữ cả câu ngắn có thuộc tính cụ thể và câu so sánh vẫn mô tả sản phẩm này. |
| `generic` | Phản hồi hợp lệ về giao hàng, đóng gói, shop hoặc nhận xét chung chưa nói cụ thể về sản phẩm. |
| `off_topic` | Chủ yếu nói về đối tượng khác hoặc chứa nội dung ngoài trải nghiệm mua hàng, chẳng hạn chép tin, quảng cáo lạc đề hoặc thông báo giao hàng của shop. |

Bản đầu có 600 review từ 18 sản phẩm. Nhóm lấy mẫu cân bằng có 360 dòng, luân phiên danh mục, sản phẩm và mức sao có sẵn. Bốn nhóm ca khó có 60 dòng mỗi nhóm, gồm câu so sánh, câu có dấu hiệu chung chung, câu ngắn và câu dài ít trùng từ với tiêu đề. Các tiêu chí này chỉ dùng để lấy mẫu. `relevance_labels.manifest.json` lưu nhóm lấy mẫu theo ID. Không dùng tỷ lệ nhãn trong CSV để suy ra tỷ lệ review lạc đề trên Shopee vì mẫu được cân bằng và lấy thêm ca khó.

Tạo bảng hoặc bộ mẫu khác từ thư mục gốc của repo bằng các lệnh dưới đây. Script từ chối ghi đè file có sẵn. Các tên lấy từ archive được kiểm tra theo đúng cặp shop ID và item ID. Trong bảng metadata mới, điền danh mục và mô tả nếu có trước khi xuất mẫu. Dùng dữ liệu gốc trong archive để khôi phục text theo ID khi huấn luyện sau này. CSV có thêm dấu nháy trước các chuỗi có thể bị Excel diễn giải thành công thức.

```powershell
python ai-service/scripts/relevance_annotations.py products --output ai-service/data/annotations/relevance_products_v2.csv
python ai-service/scripts/relevance_annotations.py sample --products ai-service/data/annotations/relevance_products_v2.csv --output ai-service/data/annotations/relevance_labels_v2.csv --count 600
```

### Train và đánh giá relevance offline

Từ thư mục gốc repo, dùng môi trường Python có NumPy, PyTorch, Transformers, Safetensors và CLI `hf`. Nếu môi trường Python đang dùng còn thiếu thư viện, cài bằng `python -m pip install numpy torch transformers safetensors huggingface_hub sentencepiece`.

```powershell
hf download intfloat/multilingual-e5-small config.json model.safetensors tokenizer.json tokenizer_config.json special_tokens_map.json sentencepiece.bpe.model --local-dir ai-service/models/multilingual-e5-small
python ai-service/scripts/train_relevance.py
```

Lệnh đầu chỉ tải file model công khai một lần. Lệnh train đọc review gốc trong `received/` theo ID, chạy embedding và logistic regression trên CPU, rồi cache embedding trong `ai-service/models/relevance-cache/`. Review và nhãn được xử lý local. Dùng `--encoder` nếu file E5 nằm ở thư mục khác, hoặc `--lexical-only` để chạy đường cơ sở chỉ dùng đặc trưng văn bản với NumPy.

Kết quả E5 nằm trong `ai-service/models/relevance-e5/`. Bản chỉ dùng đặc trưng văn bản nằm trong `ai-service/models/relevance-lexical/`. `metrics.json` ghi kết quả khi giữ lại từng nhóm danh mục để đánh giá, có số đo riêng cho từng nhóm lấy mẫu và bộ luật hiện tại. `predictions.csv` chứa dự đoán từ các fold giữ lại. `model.json` là classifier fit lại trên toàn bộ nhãn để thử offline. Các ngưỡng báo cáo dùng để quan sát precision, recall và tỷ lệ loại nhầm, chưa dùng để tự lọc review trong extension.

### Kiểm tra classifier trên sản phẩm mới

Thu review của khoảng 8–12 sản phẩm mới vào `received/`, ưu tiên nhiều danh mục và tránh chọn lại cùng mặt hàng dưới listing khác. Script dựa vào cặp shop ID và item ID trong `predictions.csv` đi kèm model để bỏ các sản phẩm đã dùng khi huấn luyện. Có thể dùng `--received` nếu để archive mới ở thư mục riêng.

```powershell
python ai-service/scripts/audit_relevance.py sample
```

Điền riêng cột `label` trong `data/annotations/relevance_audit.csv`. CSV chứa 90 review chọn ngẫu nhiên và 60 review điểm `off_topic` cao nhất trong phần ứng viên còn lại. Script mặc định chấm tối đa 2.000 review khác nội dung. Điểm và nhóm lấy mẫu nằm trong file manifest để có thể gán nhãn dựa trên nội dung. Nếu archive thiếu tiêu đề, điền tiêu đề vào bảng do lệnh `relevance_annotations.py products` xuất, rồi truyền bảng bằng `--products`.

```powershell
python ai-service/scripts/audit_relevance.py evaluate
```

`relevance_audit.metrics.json` báo riêng mẫu ngẫu nhiên và mẫu điểm cao tại các ngưỡng 0,5, 0,7 và 0,9. Đọc precision và tỷ lệ loại nhầm trên mẫu ngẫu nhiên cùng với số ca thực tế trước khi quyết định bật lọc. Các dòng bỏ trống vẫn có trong CSV và được tính vào số mẫu đã xuất, còn chỉ số chỉ dùng các dòng có nhãn. Các lệnh thực hiện offline và tạo báo cáo đánh giá, không cập nhật classifier hay kết quả trên extension.

### Xem gợi ý trong extension

Docker Compose dùng E5 và classifier trong `models/multilingual-e5-small/` và `models/relevance-e5-review-embedding/`. Chạy `docker compose up -d --build ai-service backend worker`, build và reload extension phân tích, rồi tạo lượt phân tích mới từ trang sản phẩm. Mục **Nghi lạc đề theo E5** hiển thị số review được gợi ý kiểm tra và tối đa năm ví dụ đạt ngưỡng 0,7. Những review đó vẫn được tính trong kết quả. Đặt `RELEVANCE_SUGGESTIONS=0` trong `.env` và tạo lại AI service để tắt mục gợi ý.

### Đề xuất lưu metadata trong các lần thu sau

- Dùng chung hàm đọc tên sản phẩm từ trang cho hai extension. Collector chụp tên và mô tả nếu đọc được khi bắt đầu thu, gắn vào cùng cặp shop ID và item ID trong mọi batch của phiên đó. Chấp nhận thiếu mô tả. Lấy từ nội dung trang đã hiển thị hoặc metadata của trang.
- Truyền `product_title` và `product_description` tùy chọn qua `ARCHIVE_REVIEWS` đến `POST /api/v1/reviews/archive`. Bổ sung hai trường có giới hạn độ dài vào DTO và lưu ở cấp gốc của JSON cùng `shopid` và `itemid`. Archive cũ vẫn đọc được. Script có thể lấy tên ở cấp gốc hoặc tìm trong `original_item_info` của review khớp ID.
- Với luồng phân tích, giữ `product_title` đã đi qua BullMQ và chuyển thêm mô tả khi tích hợp classifier. Nếu cần dùng metadata cho các lần phân tích lại ngoài extension, lưu tên vào cột `products.name` sẵn có và chỉ thêm cột mô tả khi cần lưu DB.

## Sentiment và aspect

Chạy từ thư mục gốc dự án với môi trường Python dùng để train đã được kích hoạt:

```powershell
python ai-service/scripts/annotation_workflow.py export --split test --count 300
python ai-service/scripts/annotation_workflow.py export --split train --count 600
```

Hai file CSV được tạo trong `ai-service/data/annotations/` cùng manifest ghi SHA-256 dữ liệu nguồn và split. Script không ghi đè file CSV đã có nhãn. Mẫu test lấy từ đúng test split của checkpoint sentiment và không dùng để huấn luyện. Mẫu train dùng để phát triển model khía cạnh; nếu cần thêm mẫu, xuất với `--output` khác thay vì ghi đè file đã gán.

Mở CSV bằng Excel và chỉ sửa sáu cột nhãn ở cuối; giữ nguyên ID và text. Lưu dạng CSV UTF-8. `manual_sentiment` nhận `negative`, `neutral`, `positive`, dựa vào **nội dung** thay vì số sao. Nếu review chỉ nói thông tin không thể hiện cảm xúc, dùng `neutral`.

Năm cột `price`, `quality`, `delivery`, `packaging`, `shop` nhận một trong `negative`, `neutral`, `positive`, `not_mentioned`. Một review có thể đề cập nhiều khía cạnh. `not_mentioned` nghĩa là câu không nói đến khía cạnh đó, không đồng nghĩa với `neutral`. Ví dụ “Hàng tốt nhưng giao chậm”: `quality=positive`, `delivery=negative`, ba cột còn lại `not_mentioned`. Trường hợp nhiều ý trái chiều trong một khía cạnh cần thống nhất quy ước trước khi gán hàng loạt; có thể dùng `neutral` nếu không có xu hướng rõ.

Sau khi hoàn tất **mọi dòng** trong file test, đánh giá model sentiment bằng nhãn tay:

```powershell
python ai-service/scripts/annotation_workflow.py evaluate --model-dir ai-service/models/sentiment-17427
```

Lệnh đánh giá kiểm tra hash dữ liệu, ID thuộc test split, nhãn hợp lệ rồi in confusion matrix, precision, recall và F1. Bảng đếm các cột khía cạnh chỉ mô tả dữ liệu được gán nhãn; chưa phải điểm đánh giá model khía cạnh. Không huấn luyện aspect hoặc review giả từ các cột nhãn trống.

## Thử nghiệm riêng cho khía cạnh giá

`data/annotations/shopee_price_supplement.csv` lưu ID và nhãn giá đọc trực tiếp từ nội dung. Các mẫu được tìm theo từ khóa và số tiền, sau đó đọc lại để phân biệt lời khen/chê giá, thông tin giá trung tính và những câu dùng từ “đánh giá” hoặc “cao” mà không nói về giá bán. Một số mẫu đề cập chi phí giao hàng hoặc đổi trả cùng với giá sản phẩm.

```powershell
python ai-service/scripts/eval_price_holdout.py
```

Script huấn luyện hai mô hình giá cơ sở và chấm trên cùng bốn sản phẩm. Cả hai mô hình đều loại bốn sản phẩm ấy khỏi tập huấn luyện. Các review trùng văn bản với tập test cũng bị loại khỏi train. Báo cáo `ai-service/models/aspects/price-holdout-metrics.json` ghi riêng điểm trên nhóm đánh giá cũ và các mẫu bổ sung tìm theo từ khóa. Thử nghiệm này đo tác động của việc thêm nhãn giá lên mô hình giá cơ sở. Để kiểm tra Transformer trên sản phẩm hoàn toàn mới, cần thu thêm review từ sản phẩm nằm ngoài 18 sản phẩm đã dùng huấn luyện checkpoint hiện tại.
