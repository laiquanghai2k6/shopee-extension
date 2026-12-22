# Benchmark AI Service

Đo trên container `spe-extension-ai-service-1` đang chạy, dùng CPU và các checkpoint gắn vào container. Kết quả chi tiết nằm trong [ai-benchmark-results.json](ai-benchmark-results.json) và [ai-chat-benchmark.json](ai-chat-benchmark.json).

## Độ trễ `/analyse`

Mỗi kích thước chạy một lượt làm nóng và 5 lượt đo tuần tự qua HTTP nội bộ. Review lấy từ tập thủ công, dùng tiêu đề sản phẩm giả lập. Độ trễ bao gồm xử lý toàn bộ pipeline và truyền JSON.

| Review/request | Trung vị | P95 | Review/giây tại trung vị |
| ---: | ---: | ---: | ---: |
| 1 | 0,076 s | 0,088 s | 13,19 |
| 8 | 0,796 s | 1,006 s | 10,05 |
| 32 | 4,114 s | 4,561 s | 7,78 |
| 128 | 16,495 s | 17,844 s | 7,76 |

P95 dùng thứ hạng gần nhất và chỉ có 5 lượt nên bằng lượt chậm nhất. Chưa đo tải đồng thời, thời gian khởi động hoặc batch lớn hơn.

## Chất lượng

| Tác vụ | Mẫu | Kết quả |
| --- | ---: | --- |
| Cảm xúc | 300 | Accuracy 69,0%, macro-F1 0,681 |
| Độ liên quan | 780 | Accuracy 88,7%, macro-F1 0,849 trên chính dữ liệu fit classifier |
| Review đáng ngờ | 207 | Accuracy 97,6%, macro-F1 0,972 trên ngữ cảnh mẫu |

Cảm xúc đo dự đoán trực tiếp của checkpoint ba lớp trên nhãn tay. F1 tiêu cực 0,739, trung tính 0,459, tích cực 0,847. Có 70 review tiêu cực bị dự đoán trung tính. Pipeline thực tế còn có bước lọc và nhãn thiếu thông tin.

Độ liên quan dùng tiêu đề và nội dung review theo đầu vào production, không có mô tả sản phẩm. Checkpoint được fit trên bộ nhãn này nên điểm 0,849 là điểm trong tập fit. Báo cáo kiểm định theo nhóm có sẵn tại `ai-service/models/relevance-e5-review-embedding/metrics.json` ghi macro-F1 0,665 khi giữ lại từng nhóm danh mục. Hai phép đo có quy trình khác nhau.

Review đáng ngờ bỏ 43 nhãn `uncertain`. Phép đo dựng tín hiệu từ các review có trong mẫu gán nhãn, theo từng sản phẩm. Mẫu có lựa chọn theo tín hiệu và thiếu ngữ cảnh của toàn bộ review sản phẩm. Điểm này chưa chứng minh khả năng phát hiện review giả trên dữ liệu mới.

### Khía cạnh

| Khía cạnh | F1 phát hiện đề cập | Macro-F1 cảm xúc khía cạnh |
| --- | ---: | ---: |
| Giá | 0,111 | 0,026 |
| Chất lượng | 0,883 | 0,610 |
| Giao hàng | 0,653 | 0,455 |
| Đóng gói | 0,412 | 0,292 |
| Shop | 0,590 | 0,351 |

Đo trên 300 review gán nhãn tay. Macro-F1 cảm xúc lấy trung bình các lớp cảm xúc có mẫu thật, tính cả lỗi bỏ sót và đề cập nhầm. Giá là điểm yếu rõ nhất trong phép đo này.

## Chat

Phép thử độ trễ ban đầu với 3 câu hỏi cho thời gian 0,028 s, 0,003 s và 0,300 s. Hai ca trả `insufficient`, một ca trả `extractive` bằng truy xuất `lexical`.

Sau khi gán nhãn, đã chạy đủ 91 ca. Có 69 ca `answerable`, 21 ca `insufficient` và 1 ca `ambiguous`. Chấm 90 ca rõ nhãn cho accuracy 58,9%, macro-F1 0,574. Trong 69 ca đủ bằng chứng, 35 ca được trả lời theo chế độ truy xuất và 34 ca báo thiếu thông tin. Precision ID dẫn chứng 97,3%, recall 40,4%, F1 0,571. Đây là phép đối chiếu ID và trạng thái trả về, chưa chấm mức hỗ trợ ngữ nghĩa của từng nhận định.

Xem [điểm chat](ai-chat-evaluation.json) và [kết quả từng ca](ai-chat-evaluation.jsonl). Phép thử dùng các review trong phiếu, không có tiêu đề sản phẩm hay thống kê toàn mẫu. Cả 38 phản hồi có dẫn chứng dùng chế độ `extractive`. Bộ câu hỏi được sinh từ dữ liệu validation nên kết quả chưa đại diện cho sản phẩm hoàn toàn mới.

## Chạy lại

Từ thư mục gốc, khi container đang chạy, dùng các lệnh PowerShell sau. Các tệp được sao chép vào thư mục tạm của container.

```powershell
docker cp ai-service/scripts/benchmark.py spe-extension-ai-service-1:/tmp/spe-ai-benchmark.py
docker cp ai-service/data/annotations/. spe-extension-ai-service-1:/tmp/spe-ai-benchmark-annotations
docker exec spe-extension-ai-service-1 python /tmp/spe-ai-benchmark.py --annotations /tmp/spe-ai-benchmark-annotations --output /tmp/spe-ai-benchmark-results.json
docker cp spe-extension-ai-service-1:/tmp/spe-ai-benchmark-results.json reports/ai-benchmark-results.json
docker exec spe-extension-ai-service-1 python /tmp/spe-ai-benchmark.py --annotations /tmp/spe-ai-benchmark-annotations --chat-only --output /tmp/spe-ai-chat-benchmark.json
docker cp spe-extension-ai-service-1:/tmp/spe-ai-chat-benchmark.json reports/ai-chat-benchmark.json
```

Để chấm nhãn chat hiện tại, sao chép lại CSV rồi chạy thêm

```powershell
docker cp ai-service/data/annotations/chat_test_manual.csv spe-extension-ai-service-1:/tmp/spe-ai-benchmark-annotations/chat_test_manual.csv
docker exec spe-extension-ai-service-1 python /tmp/spe-ai-benchmark.py --annotations /tmp/spe-ai-benchmark-annotations --chat-evaluate --output /tmp/spe-ai-chat-evaluation.json
docker cp spe-extension-ai-service-1:/tmp/spe-ai-chat-evaluation.json reports/ai-chat-evaluation.json
docker cp spe-extension-ai-service-1:/tmp/spe-ai-chat-evaluation.jsonl reports/ai-chat-evaluation.jsonl
```
