# Phân tích kết quả Locust ngoại tuyến

Script chỉ đọc các tệp CSV đã xuất, không gửi yêu cầu mạng. Dùng Python 3.9 trở lên, không cần cài thêm thư viện.

Từ thư mục gốc dự án, thay đường dẫn bằng tệp kết quả của bạn.

```powershell
python tests/performance/analyze_locust.py --stats result_stats.csv --history result_stats_history.csv --output locust-report.md --json-output locust-report.json
```

Mặc định dùng ngưỡng fail rate 5%, p95 2000 ms và p99 4000 ms. Có thể điều chỉnh theo SLO của dự án.

```powershell
python tests/performance/analyze_locust.py --stats result_stats.csv --history result_stats_history.csv --fail-rate-pct 5 --p95-ms 2000 --p99-ms 4000
```

Script kiểm tra dòng Aggregated của bảng tổng hợp và các mẫu lịch sử có lưu lượng. Một trong các giá trị vượt ngưỡng sẽ làm kết quả không đạt. Các percentile dùng đơn vị mili giây. Cần xuất các cột 95% và 99% trong CSV của Locust.

Mã thoát 0 nghĩa là đạt, 1 nghĩa là vượt ngưỡng, 2 nghĩa là dữ liệu hoặc tham số không hợp lệ. Thiếu dữ liệu không được tính là đạt.

Mẫu báo cáo tổng hợp nằm tại `results/PERFORMANCE-REPORT-TEMPLATE.md`.
