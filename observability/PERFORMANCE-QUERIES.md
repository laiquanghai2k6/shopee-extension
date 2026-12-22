# Truy vấn hiệu năng

## Metric sẵn có

Các recording rule trong `recording-rules.yml` tổng hợp API và AI service theo `service`. Cửa sổ là 5 phút.

```promql
# Apdex, T = 500 ms
sra:apdex:ratio5m

# p50, p95, p99 theo dịch vụ
histogram_quantile(0.50, sum by (le, service) (sra:http_request_duration_seconds_bucket:rate5m))
histogram_quantile(0.95, sum by (le, service) (sra:http_request_duration_seconds_bucket:rate5m))
histogram_quantile(0.99, sum by (le, service) (sra:http_request_duration_seconds_bucket:rate5m))

# CPU theo số lõi sử dụng và RAM RSS của process
rate(process_cpu_seconds_total[5m])
process_resident_memory_bytes

# Độ trễ event loop của Node
nodejs_eventloop_lag_seconds
```

Apdex tính cả phản hồi 4xx/5xx là không hài lòng theo quy ước của dự án. Không có lưu lượng thì tỷ lệ có thể không có giá trị.

## Saturation theo giới hạn tài nguyên

Các ví dụ sau cần metric từ nguồn bổ sung. Compose hiện chưa cung cấp cAdvisor hoặc PostgreSQL exporter. Điều chỉnh nhãn theo nguồn dữ liệu thực tế và xác nhận giới hạn tài nguyên có giá trị hữu hạn.

```promql
# CPU theo quota container, phần trăm. Loại container không có quota dương.
100 * sum by (instance, id) (rate(container_cpu_usage_seconds_total{image!=""}[5m]))
  / on (instance, id)
  ((max by (instance, id) (container_spec_cpu_quota{image!=""}) > 0)
   / on (instance, id) max by (instance, id) (container_spec_cpu_period{image!=""}))

# RAM working set / giới hạn container, phần trăm
100 * max by (instance, id) (container_memory_working_set_bytes{image!=""})
  / on (instance, id) (max by (instance, id) (container_spec_memory_limit_bytes{image!=""}) > 0)

# Kết nối PostgreSQL / max_connections, phần trăm
100 * sum by (instance) (pg_stat_database_numbackends)
  / on (instance) max by (instance) (pg_settings_max_connections)
```

Truy vấn PostgreSQL cần exporter cung cấp cả hai metric trên cùng nhãn `instance`. Một số exporter không xuất `pg_settings_max_connections` theo mặc định. Số kết nối theo database có thể khác số toàn cụm do các kết nối hệ thống và cách exporter thu thập. Đối chiếu với số liệu PostgreSQL trước khi đặt ngưỡng.

RAM giới hạn có thể là giới hạn của máy chạy container khi chưa đặt quota riêng. CPU theo quota không áp dụng cho container không có quota. Các chỉ số này chưa phản ánh hàng đợi hoặc thời gian chờ của pool kết nối ứng dụng.
