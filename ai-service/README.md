# Huấn luyện trên review Shopee

## Dùng model thật trong extension

Sau khi `train_sentiment.py` tạo `models/sentiment/model.safetensors` và `dataset.json`, chạy từ thư mục gốc:

```powershell
docker compose up --build -d ai-service backend worker
cd extension
npm run build
```

Reload `extension/dist` trong `chrome://extensions`, tải lại trang Shopee, đăng nhập trong popup và bấm **Phân tích sản phẩm**. Extension gửi tối đa 200 review vào PostgreSQL; worker gọi `ai-service` nội bộ để phân loại văn bản, rồi popup tự tải kết quả. `AI_SERVICE_TOKEN` trong `.env` được dùng giữa worker và service; không cần đưa token vào extension. Lệnh `docker compose ps` cho biết service có healthy hay không; xem lỗi qua `docker compose logs -f ai-service worker`.

Kết quả hiện là phân bố **cảm xúc của review**, không kết luận review giả và chưa có tính năng hỏi đáp. Lượt phân tích cũ từng được tạo bởi mock cần bấm phân tích lại.

Nếu train lại model, khởi động lại service để nạp checkpoint mới: `docker compose restart ai-service`.

## Dữ liệu huấn luyện

Nguồn dữ liệu huấn luyện cảm xúc mặc định là `data/clean/shopee.jsonl`. Script **không tải bộ ViSFD**. Tạo/cập nhật file này từ các JSON mà collector lưu trong `received/`:

```powershell
python ai-service/scripts/prepare_shopee.py
python ai-service/scripts/train_sentiment.py
python ai-service/scripts/eval_sentiment.py
```

Có thể chạy lệnh từ thư mục gốc. Nhãn yếu suy từ số sao: 1–2 = tiêu cực (0), 3 = trung tính (1), 4–5 = tích cực (2). Script chia phân tầng 80% train, 10% validation, 10% test với seed 42; class weights chỉ tính từ train. Kết quả được ghi vào `ai-service/models/sentiment/`, kèm `dataset.json` chứa SHA-256 của file đầu vào. Nếu file Shopee thay đổi, hãy train lại trước khi đánh giá.

Model dùng checkpoint nền `xlm-roberta-base` của Transformers; checkpoint nền có thể được tải từ model hub nếu chưa có trong cache. **Dữ liệu fine-tune chỉ lấy từ file Shopee cục bộ.** Model đã có sẵn trong `models/sentiment/` từ lượt huấn luyện trước không tự chuyển thành model Shopee; phải chạy `train_sentiment.py` để thay thế.

File Shopee hiện chỉ có `text`, `stars`, `label` và ID sản phẩm/review, **không có nhãn `aspects`**. `train_aspects.py` sẽ dừng với thông báo rõ ràng; cần gán nhãn khía cạnh cho review Shopee trước khi dùng nó. Model khía cạnh cũ trong `models/aspect/` không phải model đã train trên Shopee.

Lưu ý về đánh giá: bộ dữ liệu hiện có review của một sản phẩm. Test chia theo review nên chỉ đo khả năng trên review khác của **sản phẩm đó**, không chứng minh model tổng quát tốt trên sản phẩm khác. Nhãn suy từ số sao cũng có thể lệch với ý nghĩa của câu viết.

Nếu `.venv` không chạy vì Python gốc đã bị gỡ, cài Python rồi tạo lại virtualenv và cài các gói `torch`, `transformers`, `datasets`, `accelerate`, `numpy`, `scikit-learn`. Không xóa môi trường cũ khi còn cần kiểm tra gói đã cài.
