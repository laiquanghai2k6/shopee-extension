# Báo cáo hiệu năng

## Thông tin

| Trường | Giá trị |
|---|---|
| Ngày, người thực hiện | |
| Phiên bản / commit | |
| Môi trường, cấu hình tài nguyên | |
| Thời gian quan sát | |
| Nguồn dữ liệu / đường dẫn tệp | |
| Phạm vi endpoint | |
| Ngưỡng và đơn vị | |

## Kết quả

Ghi N/A khi nguồn không cung cấp metric. Không lấy trung bình các percentile của từng endpoint để suy ra percentile tổng.

| Chỉ số | k6 | Locust | Ngưỡng | Kết quả |
|---|---:|---:|---:|---|
| Tổng request | | | | |
| RPS | | | | |
| Fail rate (%) | | | | |
| p50 (ms) | | | | |
| p95 (ms) | | | | |
| p99 (ms) | | | | |
| p99 / p95 | | | | |
| Apdex (T ghi rõ) | | | | |
| CPU / quota (%) | | | | |
| RAM / limit (%) | | | | |
| DB connections / max (%) | | | | |

## Chất lượng dữ liệu

- Cửa sổ thời gian và số mẫu
- Nguồn percentile và đơn vị gốc
- Metric thiếu, khác biệt giữa hai nguồn
- Lỗi 5xx theo nhóm nguyên nhân

## Kết luận

- Kết quả đạt / không đạt / chưa đủ dữ liệu
- Chỉ số vượt ngưỡng và thời điểm
- Hạn chế của kết quả
- Việc cần theo dõi và người phụ trách
