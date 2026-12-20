# Ảnh bổ sung cho báo cáo SprintHub

Lưu ảnh trong thư mục này với tên bên dưới. Mỗi vị trí nhận tệp PNG, JPG hoặc PDF theo thứ tự ưu tiên đó. Giữ nguyên phần tên trước dấu chấm. Khi biên dịch lại main.tex, ảnh có sẵn sẽ hiện đúng vị trí. Cấu hình mặc định ẩn khung ảnh còn thiếu. Bật `\hienkhungthieutrue` khi cần rà vị trí. Dùng dữ liệu thử và che QR, token, khóa trạm cùng thông tin cá nhân. Các tệp bên dưới là minh chứng dự kiến. Số hình và trang sẽ thay đổi tùy số tệp thật được thêm.

| Tên tệp | Nội dung cần thể hiện |
|---|---|
| `swagger.png` | Chụp Swagger UI với các nhóm API, thu gọn các vùng xác thực và ẩn thông tin máy chủ. |
| `dong-bo.png` | Chụp trước và sau nối lại LAN tại CP1, thể hiện số lượt chờ và phản hồi API-62. |
| `kiem-thu-v4.png` | Chụp tổng kết các bộ kiểm thử backend, PGlite, E2E và RFID tại e67701f. Ghi rõ số ca mỗi bộ, che đường dẫn cá nhân và biến môi trường. |
| `dong-thoi-v4.png` | Chụp kết quả kiểm tra đa kết nối PostgreSQL 17.12 và mốc UTC ở hai múi giờ. Che chuỗi kết nối. |
| `tai-khoan.png` | Màn hình đăng nhập và trạng thái chờ xác minh email. |
| `cau-hinh.png` | Trang cấu hình và danh sách trạm có vị trí trên tuyến. |
| `nhan-su.png` | Phạm vi quyền PTCM và phân công nhân viên trạm. |
| `dang-ky.png` | Biểu mẫu và kết quả tạo đơn có thời hạn giữ suất. |
| `thanh-toan.png` | Đơn đã thanh toán nhưng đang chờ duyệt. |
| `duyet.png` | Đơn được duyệt có BIB và wave, che mã QR. |
| `race-kit.png` | Giao diện điện thoại tại quầy sau khi giao kit. |
| `dieu-hanh.png` | Bảng điều hành có một đầu đọc chưa sẵn sàng. |
| `du-phong.png` | Phiếu dự phòng đã lưu và mã biên bản. |
| `xac-minh.png` | Hồ sơ thiếu START và bằng chứng dùng để xử lý. |
| `ket-qua.png` | Bảng đã công bố và lịch sử thay đổi. |
| `tra-cuu.png` | Bản đồ, nhật ký mốc và nhãn trạng thái kết quả. |
| `khieu-nai.png` | Hồ sơ khiếu nại đã ẩn danh cùng phiên bản đối chiếu. |
| `thong-bao.png` | Thông báo mẫu và trạng thái đã đọc. |
| `bao-cao.png` | Số liệu và tệp xuất ở cùng bộ lọc. |
| `chung-nhan.png` | Mẫu PDF từ dữ liệu giả và trạng thái lô đã hoàn thành. |

## Sơ đồ của nhóm đã có trong Chương 3

| Hình | Nội dung | Nguồn |
|---|---|---|
| 1–15 | Ca sử dụng tổng quát và phân rã | UC_Diagram |
| 16 | Biểu đồ hoạt động toàn hệ thống | DACN-261-Activity.drawio.png |
| 17–38 | 22 biểu đồ tuần tự | Sequence_Diagram |
| 39–40 | EERD và lược đồ quan hệ | EERD_DACN-EERD.png, EERD_DACN-Schema.png |
| 43 | Biểu đồ lớp nghiệp vụ | Class diagram.drawio.png |

Hình 1–40 có nguồn draw.io nhúng trong PNG. Mỗi tệp chứa một sơ đồ riêng. Tệp tổng `docs/so-do-v4/SprintHub-v4.drawio` có 40 tab theo đúng thứ tự. Hình 41 và 42 được vẽ trong LaTeX. Hình 43 giữ nguyên ảnh của nhóm.

Cả 22 hình tuần tự đều được kết xuất từ mô hình draw.io. Có thể mở riêng [22 tab tuần tự](../docs/so-do-v4/SprintHub-22-so-do-tuan-tu.drawio) hoặc dùng [gói ảnh và nguồn](../docs/so-do-v4/SprintHub-22-so-do-tuan-tu.zip). Nhãn trên hình dùng tên nghiệp vụ. Tên tệp ảnh giữ nguyên để LaTeX tự nhận thay đổi. Thư mục `Sequence_Diagram` giữ hai tệp PlantUML `SQ12.3.puml` và `SQ13.puml` đã đồng bộ, cùng hai ảnh `seq_UC12_3.png` và `seq_UC13.png`. Bộ nguồn tương ứng của cả 22 sơ đồ nằm trong thư mục PlantUML của gói sơ đồ. Các nguồn PlantUML mô tả cùng thông điệp, phần mềm có thể tự căn bố cục khác draw.io.

Báo cáo dùng A4 dọc. Hình 22 và 27 đã chuyển về chiều đọc thẳng. Hình 39 và 43 được xoay riêng trong LaTeX. Khi thay ảnh giữ đúng tên tệp, kể cả khoảng trắng và dấu tiếng Việt.

Xem [bảng đối chiếu UC](../docs/so-do-v4/DOI_CHIEU_22_UC.md) để tìm từng trang trong PDF ngày 20/12/2026.

## Ảnh giao diện đã hiện thực (Mục 5, "Giao diện đã hiện thực theo ca sử dụng")

Thư mục `giao-dien/` chứa 71 ảnh JPEG (rộng 1440 px, nén để PDF nhẹ hơn) chụp ngày 20/12/2026 từ nhánh `Huy-frontend` chạy cục bộ. Tên tệp bắt đầu bằng mã ca sử dụng: `UC06-2-gan-chip.jpg` thuộc UC06.2 (dấu chấm trong mã UC đổi thành gạch ngang để LaTeX không nhầm phần mở rộng). Mỗi ca sử dụng có ít nhất một ảnh thao tác và một ảnh kết quả. Dữ liệu là hai giải mẫu "Giải chạy phong trào SprintHub 2026" và "Giải chạy SprintHub mùa 2 - 2027" với tài khoản thử `demo-bc-*@example.com`.

## Ảnh khảo sát thị trường (Mục 2.1)

Thư mục `khao-sat/` chứa 7 ảnh chọn từ bộ ảnh khảo sát ngày 09/11/2026 (Specialized-Project/research_notes). Đã loại các ảnh có họ tên VĐV thật hoặc thông tin liên hệ cá nhân.

## PDF để nộp (giới hạn 30 MB)

Ảnh gốc giữ độ phân giải cao nên build thường cho PDF khoảng 40 MB. Chạy `python tools/nen-pdf.py` để tạo `main.pdf` nhẹ (khoảng 21 MB): script build trên bản sao đã thu nhỏ ảnh, không sửa ảnh trong thư mục này.
