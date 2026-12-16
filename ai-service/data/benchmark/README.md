# Benchmark thủ công cho các tính năng AI

Bộ benchmark tách theo tác vụ vì mỗi tính năng có loại nhãn và cách chấm khác nhau. Không gộp mọi thứ thành một điểm accuracy.

## Dữ liệu đã có nhãn

| Tính năng | Bộ dữ liệu | Trạng thái |
| --- | --- | --- |
| Cảm xúc | `../annotations/shopee_test_manual.csv`, cột `manual_sentiment` | 300 review thuộc test split, đã gán nhãn |
| Khía cạnh giá, chất lượng, giao hàng, đóng gói, shop | Cùng CSV, năm cột khía cạnh | 300 review đã gán nhãn; các khía cạnh có số lượng nhãn dương khác nhau |
| Review liên quan | `../annotations/relevance_labels_combined.csv` | 780 nhãn tay: `relevant`, `generic`, `off_topic` |

Các file huấn luyện và manifest hiện có vẫn nằm trong `../annotations/`; file này không thay thế dữ liệu huấn luyện.

## Cần người gán nhãn

### Review đáng ngờ

Điền cột `label` trong `../annotations/shopee_review_risk_test.csv`:

- `suspicious`: có dấu hiệu phối hợp hoặc bất thường rõ trong review và các thông tin đối chiếu.
- `no_clear_signal`: không thấy dấu hiệu đủ rõ để gọi là đáng ngờ. Nhãn này không khẳng định review chắc chắn là thật.
- `uncertain`: dữ liệu hiện có không đủ để quyết định.

Đọc review cùng `peer`, `burst`, thời gian và sản phẩm. Không xem điểm hoặc nhãn yếu của mô hình như đáp án đúng. Tập hiện có có 250 review. Đây là mẫu audit ban đầu; cần thêm mẫu dương được người xác minh nếu muốn ước lượng ổn định khả năng phát hiện review đáng ngờ hiếm gặp.

### Chat hỏi đáp có dẫn chứng

Tạo phiếu bằng lệnh từ thư mục gốc repo:

```powershell
python ai-service/scripts/export_chat_benchmark.py
```

Lệnh tạo `../annotations/chat_test_manual.csv` với 91 tình huống. Mỗi dòng có câu hỏi, review làm bằng chứng và `weak_claims_json` chỉ để tham khảo. Điền:

- `manual_status`: `answerable`, `insufficient`, hoặc `ambiguous`.
- `gold_claims_json`: JSON array các nhận định ngắn kèm ID review hỗ trợ trực tiếp, ví dụ `[{"text":"Đóng gói chắc chắn","review_ids":["123"]}]`. Nếu không đủ bằng chứng, dùng `[]`.
- `annotator_notes`: ghi lý do cho ca mơ hồ hoặc không thống nhất.

Không chấp nhận nhận định nếu review được dẫn không hỗ trợ trực tiếp. Không suy rộng từ một review thành kết luận về tất cả người mua.

## Giới hạn cần biết

Các tình huống chat ban đầu được sinh bằng luật từ tập validation hiện có. Sau khi gán nhãn, dùng chúng để kiểm tra thủ công/dev; chưa xem đây là test cuối độc lập nếu tập validation đã được dùng để chọn hoặc tinh chỉnh model. Để có benchmark chat cuối đáng tin cậy, cần thu review từ sản phẩm mới chưa xuất hiện trong dữ liệu train/validation, rồi tạo tình huống hỏi đáp và gán nhãn vàng trên các sản phẩm đó.

Tương tự, số đo review đáng ngờ trên nhãn tự động chỉ đo độ khớp với luật. Báo cáo benchmark cuối nên ghi rõ nguồn nhãn, số mẫu từng lớp, confusion matrix, precision, recall, F1 và khoảng tin cậy; với các lớp hiếm, không dựa riêng vào accuracy.
