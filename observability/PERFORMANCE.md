# Theo dõi hiệu năng

Dashboard **Shopee · Performance** được Grafana nạp từ thư mục provisioning trong Docker Compose. Dashboard dùng số liệu từ lưu lượng ứng dụng đang phục vụ.

## Các chỉ số

- Latency p50, p95, p99 và tỷ lệ p99/p95 được ước lượng từ histogram trong cửa sổ 5 phút.
- Traffic và 5xx hiển thị theo dịch vụ. Lỗi máy chủ được phân nhóm theo nguyên nhân ứng dụng có giới hạn số nhóm.
- CPU tính theo số lõi sử dụng, bộ nhớ theo RSS và độ trễ event loop là tín hiệu áp lực tài nguyên. Để tính mức bão hòa theo phần trăm cần bổ sung giới hạn tài nguyên của môi trường triển khai.
- Apdex dùng T = 500 ms và 4T = 2 giây. Phản hồi 2xx/3xx trong T được tính là hài lòng, trong 4T là chấp nhận được, các phản hồi còn lại tính là không hài lòng. Điểm bằng số hài lòng cộng một nửa số chấp nhận được, chia tổng số phản hồi.

Các phân vị phụ thuộc độ phân giải của các bucket. Khi chưa có lưu lượng, biểu đồ có thể không có dữ liệu. Ngưỡng Apdex 0,85 là giá trị khởi đầu để theo dõi, cần điều chỉnh theo mục tiêu dịch vụ.

## Cấu hình

- `recording-rules.yml` tổng hợp các chuỗi Prometheus.
- `alerts.yml` chứa cảnh báo p95 và Apdex.
- `grafana/dashboards/performance.json` chứa dashboard.

Sau khi áp dụng cấu hình, mở Grafana ở cổng 3000 theo cấu hình Compose và chọn thư mục **Shopee**.
