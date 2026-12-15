# Báo cáo chức năng của extension Shopee Review Analyzer

## 1. Tổng quan

Dự án cung cấp hai tiện ích Chrome hoạt động trên trang sản phẩm Shopee Việt Nam:

1. **Shopee Review Analyzer**: thu thập và phân tích đánh giá sản phẩm, hiển thị báo cáo, đồng thời hỗ trợ hỏi đáp về kết quả.
2. **Shopee Review Collector**: thu thập review theo mức sao và lưu dữ liệu thô để phục vụ xây dựng tập dữ liệu.

Báo cáo này mô tả chức năng được triển khai trong mã nguồn hiện tại. Hai tiện ích có mục đích và cách lưu dữ liệu khác nhau.

## 2. Shopee Review Analyzer

### 2.1. Tích hợp với trang sản phẩm

Khi người dùng mở trang sản phẩm Shopee có định dạng mã shop và mã sản phẩm, extension thêm cụm điều khiển trực tiếp lên trang. Người dùng có thể nhập số lượng review cần lấy (từ 1 đến 5.000), bắt đầu phân tích, theo dõi trạng thái xử lý và mở popup để xem báo cáo khi hoàn tất.

Extension đọc thông tin sản phẩm cần thiết như mã shop, mã sản phẩm, tên sản phẩm và một số thông tin trang để hỗ trợ việc đánh giá mức độ liên quan của review. Review được lấy từ Shopee theo từng mức sao. Extension phân bổ số lượng yêu cầu cho các mức sao và tiếp tục lấy từ nhóm còn dữ liệu nếu một nhóm không đủ số lượng. Các review trùng lặp hoặc không có mã định danh hợp lệ được loại khỏi mẫu trước khi gửi.

### 2.2. Tài khoản và bảo vệ dữ liệu

Popup hỗ trợ đăng ký và đăng nhập bằng email, cùng với đăng nhập Google khi được cấu hình. Sau đăng nhập, phiên truy cập được lưu trong vùng lưu trữ cục bộ của Chrome để gọi API. Người dùng có thể đăng xuất. Backend gắn dữ liệu phân tích với tài khoản và chỉ cho chủ sở hữu xem kết quả hoặc sử dụng chức năng hỏi đáp.

### 2.3. Lưu review và xử lý phân tích

Review được gửi lên backend theo lô tối đa 50 bản ghi, lưu trong PostgreSQL và khử trùng lặp theo mã review. Sau đó extension tạo yêu cầu phân tích bất đồng bộ. Popup và nút trên trang cập nhật trạng thái như đang chờ, đang chạy, hoàn tất hoặc thất bại; extension tiếp tục kiểm tra tiến độ và cho phép mở báo cáo khi xử lý xong.

### 2.4. Nội dung báo cáo

Báo cáo trong popup tổng hợp các nhóm thông tin sau:

- **Phạm vi mẫu**: số review yêu cầu, đã thu thập, được phân tích, bị bỏ qua do không có nội dung hoặc bị loại do không phù hợp; kèm phân bố số sao khi có dữ liệu.
- **Cảm xúc chung**: số lượng và tỷ lệ review tích cực, trung tính, tiêu cực và chưa đủ thông tin; có nhận định tổng quan theo các ngưỡng của ứng dụng.
- **Cảm xúc theo khía cạnh**: lượt đề cập và phân bố cảm xúc cho những khía cạnh như giá, chất lượng, giao hàng, đóng gói và cửa hàng; có thể bổ sung khía cạnh riêng theo ngành hàng.
- **Điểm nổi bật và vấn đề**: khía cạnh nhận phản hồi tốt, khía cạnh có nhiều hoặc tỷ lệ phản hồi tiêu cực cao, cùng các vấn đề được trích xuất từ nội dung review.
- **Dấu hiệu cần kiểm tra**: thống kê các tín hiệu như nội dung trùng hoặc gần trùng, review có dấu hiệu bất thường và review có thể lạc đề; báo cáo có thể hiển thị lý do và nhóm nội dung đại diện.
- **Review tiêu biểu**: trích dẫn một số review tích cực, trung tính, tiêu cực hoặc chưa đủ thông tin để làm ví dụ cho kết quả.
- **Cảnh báo về dữ liệu**: nêu chênh lệch số liệu nếu có và nhắc rằng kết quả chỉ phản ánh mẫu đã thu thập.

Việc phân tích cảm xúc, khía cạnh, mức độ liên quan và dấu hiệu cần kiểm tra được thực hiện bởi AI Service phía sau. Phần dựng và hiển thị báo cáo trong extension định dạng các kết quả đó thành bảng, tỷ lệ và phần diễn giải.

### 2.5. Hỏi đáp về sản phẩm và review

Khi phân tích hoàn tất và dữ liệu hỏi đáp khả dụng, popup cho phép người dùng đặt câu hỏi bằng tiếng Việt, chẳng hạn về chất lượng, đóng gói hoặc nội dung review. Câu trả lời dựa trên thống kê và mẫu review thuộc lượt phân tích hiện tại; giao diện có thể hiển thị các review dẫn chứng kèm mã review và số sao. Lịch sử hỏi đáp được lưu cục bộ theo tài khoản và sản phẩm để khôi phục trong popup.

Nếu AI chatbot không sẵn sàng, hệ thống có thể sử dụng thống kê hoặc trích đoạn review làm câu trả lời dự phòng. Hỏi đáp chỉ hoạt động với lượt phân tích đã hoàn tất và có dữ liệu phù hợp.

## 3. Shopee Review Collector

Đây là tiện ích đi kèm, phục vụ thu thập dữ liệu thô thay vì tạo báo cáo cho người mua. Trên trang sản phẩm, người dùng chọn một mức sao cụ thể hoặc chọn tất cả mức sao, sau đó bấm **Thu thập review**. Tiện ích lấy tối đa 1.000 review cho mỗi mức sao, gửi dữ liệu theo lô và hiển thị tiến độ, số review đã lưu, số file hoặc lỗi phát sinh.

Dữ liệu được lưu thành các file JSON trong thư mục `received/` thông qua backend cục bộ. Collector không yêu cầu đăng nhập. Các file có thể được dùng ở bước chuẩn bị dữ liệu huấn luyện; dữ liệu có thể được khử trùng lặp theo mã review trong quy trình đó.

## 4. Luồng hoạt động tổng quát

```text
Trang sản phẩm Shopee
        │
        ├── Analyzer: lấy review theo sao → Backend → PostgreSQL
        │                                → hàng đợi xử lý → AI Service
        │                                → báo cáo và hỏi đáp trong popup
        │
        └── Collector: lấy review theo lựa chọn → Backend cục bộ
                                               → file JSON trong received/
```

Backend, PostgreSQL, hàng đợi tác vụ và AI Service là các thành phần hỗ trợ phía sau; extension là giao diện thao tác và cầu nối với trang Shopee/API.

## 5. Giới hạn và lưu ý khi diễn giải

- Kết quả mô tả mẫu review được extension thu thập, không đại diện chắc chắn cho toàn bộ khách hàng hoặc mọi review của sản phẩm.
- Số lượng lấy được có thể thấp hơn số yêu cầu nếu Shopee không còn trả đủ review ở các mức sao hoặc việc truy xuất bị gián đoạn.
- Cờ “cần kiểm tra” chỉ thể hiện tín hiệu bất thường để người dùng xem xét; không xác nhận review là giả.
- Chất lượng kết quả AI phụ thuộc vào nội dung và quy mô mẫu, model đã cài đặt, cũng như khả năng truy cập trang Shopee và các dịch vụ backend.
- Collector là công cụ kỹ thuật phục vụ lưu trữ và chuẩn bị dữ liệu; file JSON không phải báo cáo phân tích dành cho người dùng cuối.

## 6. Kết luận

Chức năng chính của **Shopee Review Analyzer** là thu thập một mẫu review có phân bổ theo số sao, gửi mẫu lên hệ thống để phân tích, trình bày kết quả có cấu trúc và hỗ trợ hỏi đáp dựa trên dữ liệu của lượt phân tích. **Shopee Review Collector** bổ sung khả năng lưu review thô theo mức sao để phục vụ xây dựng dữ liệu. Hai tiện ích cùng khai thác review từ trang sản phẩm Shopee nhưng hướng tới hai quy trình sử dụng riêng biệt.
