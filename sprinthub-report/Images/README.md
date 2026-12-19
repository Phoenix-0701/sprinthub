# Ảnh bổ sung cho báo cáo SprintHub

Lưu ảnh trong thư mục này với tên bên dưới. Mỗi vị trí nhận tệp PNG, JPG hoặc PDF theo thứ tự ưu tiên đó. Giữ nguyên phần tên trước dấu chấm. Khi biên dịch lại main.tex, ảnh có sẵn sẽ thay khung đỏ. Dùng dữ liệu thử và che QR, token, khóa trạm cùng thông tin cá nhân. Số hình và trang theo bản PDF ngày 19/12/2026, dùng số in ở chân trang.

| Hình | Trang | Tên tệp | Nội dung cần thể hiện |
|---|---|---|---|
| 45 | 81 | `swagger.png` | Chụp Swagger UI với các nhóm API, thu gọn các vùng xác thực và ẩn thông tin máy chủ. |
| 47 | 83 | `dong-bo.png` | Chụp trước và sau nối lại LAN tại CP1, thể hiện số lượt chờ và phản hồi API-62. |
| 48 | 85 | `kiem-thu-v4.png` | Chụp tổng kết các bộ kiểm thử backend, PGlite, E2E và RFID tại e67701f. Ghi rõ số ca mỗi bộ, che đường dẫn cá nhân và biến môi trường. |
| 49 | 85 | `dong-thoi-v4.png` | Chụp kết quả kiểm tra đa kết nối PostgreSQL 17.12 và mốc UTC ở hai múi giờ. Che chuỗi kết nối. |
| 51 | 86 | `tai-khoan.png` | Màn hình đăng nhập và trạng thái chờ xác minh email. |
| 53 | 86 | `cau-hinh.png` | Trang cấu hình và danh sách trạm có vị trí trên tuyến. |
| 55 | 87 | `nhan-su.png` | Phạm vi quyền PTCM và phân công nhân viên trạm. |
| 57 | 87 | `dang-ky.png` | Biểu mẫu và kết quả tạo đơn có thời hạn giữ suất. |
| 59 | 88 | `thanh-toan.png` | Đơn đã thanh toán nhưng đang chờ duyệt. |
| 61 | 88 | `duyet.png` | Đơn được duyệt có BIB và wave, che mã QR. |
| 63 | 89 | `race-kit.png` | Giao diện điện thoại tại quầy sau khi giao kit. |
| 65 | 89 | `dieu-hanh.png` | Bảng điều hành có một đầu đọc chưa sẵn sàng. |
| 67 | 90 | `du-phong.png` | Phiếu dự phòng đã lưu và mã biên bản. |
| 69 | 90 | `xac-minh.png` | Hồ sơ thiếu START và bằng chứng dùng để xử lý. |
| 71 | 91 | `ket-qua.png` | Bảng đã công bố và lịch sử thay đổi. |
| 73 | 91 | `tra-cuu.png` | Bản đồ, nhật ký mốc và nhãn trạng thái kết quả. |
| 75 | 92 | `khieu-nai.png` | Hồ sơ khiếu nại đã ẩn danh cùng phiên bản đối chiếu. |
| 77 | 92 | `thong-bao.png` | Thông báo mẫu và trạng thái đã đọc. |
| 79 | 93 | `bao-cao.png` | Số liệu và tệp xuất ở cùng bộ lọc. |
| 81 | 93 | `chung-nhan.png` | Mẫu PDF từ dữ liệu giả và trạng thái lô đã hoàn thành. |

## Sơ đồ của nhóm đã có trong Chương 3

| Hình | Nội dung | Nguồn |
|---|---|---|
| 1–15 | Ca sử dụng tổng quát và phân rã | UC_Diagram |
| 16 | Biểu đồ hoạt động toàn hệ thống | DACN-261-Activity.drawio.png |
| 17–38 | 22 biểu đồ tuần tự | Sequence_Diagram |
| 39–40 | EERD và lược đồ quan hệ | EERD_DACN-EERD.png, EERD_DACN-Schema.png |
| 43 | Biểu đồ lớp nghiệp vụ | Class diagram.drawio.png |

Hai hình 37 và 38 được xuất cục bộ bằng PlantUML từ hai trang SQ12.3 và SQ13 nhúng trong DACN_261_SequenceDiagram-SQ1.1.drawio.png. Thư mục Sequence_Diagram giữ cả hai tệp nguồn SQ12.3.puml và SQ13.puml cùng hai bản xuất seq_UC12_3.png và seq_UC13.png. Khi có bản PNG mới từ nhóm, thay trực tiếp hai bản xuất hoặc cập nhật đường dẫn trong Contents/tuan_tu.tex.

Toàn bộ báo cáo dùng A4 dọc. Hình 16 được thu nhỏ theo chiều cao. Các hình 22, 27, 39 và 43 được xoay riêng 90° trong LaTeX, giữ nguyên hướng trang và chú thích. Các tệp ảnh gốc không thay đổi.
