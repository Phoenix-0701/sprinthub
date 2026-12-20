# SprintHub Server

Backend NestJS 12 dùng Prisma 6 và PostgreSQL. Bạn có thể chạy backend độc lập và dùng Swagger UI làm giao diện gửi yêu cầu, kể cả khi chưa chạy frontend.

## 1. Chạy backend trên máy cá nhân

Chuẩn bị Node.js 24 (dự án đã được kiểm tra với 24.22.1), npm và một database PostgreSQL mà bạn có quyền tạo bảng, dành cho phát triển. Có thể dùng PostgreSQL trên máy hoặc một dự án Supabase. Các lệnh dưới đây dùng PowerShell.

Mở terminal tại thư mục gốc `sprinthub` và chạy các lệnh sau.

```powershell
cd sprinthub-server
npm ci
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Trong `sprinthub-server/.env`, điền hai chuỗi kết nối tới **cùng một database**. Nếu dùng Supabase, lấy thông tin tại mục **Connect** của dự án. [Hướng dẫn Prisma của Supabase](https://supabase.com/docs/guides/database/prisma)

| Biến | Dùng ở đâu |
| --- | --- |
| `DATABASE_URL` | NestJS dùng khi đọc và ghi dữ liệu. |
| `DIRECT_URL` | Prisma Migrate dùng để áp dụng các migration. Với PostgreSQL trên máy, có thể dùng cùng URL với `DATABASE_URL`. Với Supabase, dùng kết nối trực tiếp hoặc session pooler dành cho migration. |

NestJS ưu tiên biến môi trường của hệ điều hành, kế đến là `.env.local`, rồi `.env`. Các lệnh Prisma bên dưới đọc `.env` hoặc biến môi trường của terminal. Nếu máy đã có `.env.local`, hãy kiểm tra các URL trong đó để ứng dụng và lệnh migration cùng trỏ đến database phát triển đã chọn.

```powershell
npm run auth:setup
npm run prisma:generate
npm run prisma:deploy
npm run start:dev
```

- `auth:setup` sinh các khóa xác thực còn thiếu và lưu ở `.env.local`. Giữ lại tệp này giữa các lần chạy.
- `prisma:generate` tạo Prisma Client từ schema. `prisma:deploy` áp dụng các migration còn thiếu vào database đã cấu hình, gồm cả trigger và ràng buộc SQL của dự án.
- `start:dev` chạy backend và tự nạp lại khi sửa code. Trong các lần chạy sau, nếu dependency, schema và migration đều như cũ, chỉ cần `npm run start:dev`.

| Địa chỉ mặc định | Dùng để làm gì |
| --- | --- |
| [Swagger UI](http://localhost:3001/docs) | Xem tài liệu, nhập dữ liệu và gọi thử API. |
| [OpenAPI JSON](http://localhost:3001/docs-json) | Xem bản máy đọc được, gồm đường dẫn, phương thức, quyền và schema của mỗi operation. |
| [Thông tin backend](http://localhost:3001/api/v1) | Kiểm tra tên dịch vụ và phiên bản API. |
| [Health live](http://localhost:3001/api/v1/health/live) | Kiểm tra tiến trình backend còn trả lời. |
| [Health ready](http://localhost:3001/api/v1/health/ready) | Kiểm tra khả năng truy vấn database. HTTP `200` là sẵn sàng, `503` là kiểm tra thất bại hoặc quá hạn. `/api/v1/health` cũng thực hiện phép kiểm tra này. |

Nếu đổi `PORT`, dùng cổng mới trong các địa chỉ trên. Nếu truy cập được health nhưng `/docs` trả `404`, kiểm tra `SWAGGER_ENABLED=true` rồi khởi động lại backend. Frontend mặc định dùng cổng `3000`.

## 2. Đọc một operation trong Swagger

Một **operation** là một phương thức HTTP trên một đường dẫn cụ thể. Ví dụ, **API-12** là `GET /api/v1/public/races`. Dự án có **107 mã API nghiệp vụ và 108 operation mang mã** vì API-43 nhận IPN thanh toán VNPAY bằng cả `GET` và `POST` trên cùng đường dẫn. Các route giới thiệu dịch vụ và health được tính riêng.

Mở Swagger UI, mở nhóm **Khám phá giải**, rồi chọn **API-12 · Tìm giải công khai**. Bảng sau diễn giải các mục theo thứ tự hiển thị.

| Mục trên Swagger UI | Cách đọc |
| --- | --- |
| Phương thức, đường dẫn và mô tả | `GET` đọc dữ liệu. Một operation có `{maGiai}` trong đường dẫn cần mã giải thực tế ở đúng vị trí đó. |
| **Parameters** | `path` là giá trị nằm trong URL, `query` là tham số sau dấu `?`, `header` là thông tin gửi kèm. Trường có chữ **required** bắt buộc phải điền. |
| **Request body** | Khi operation cần nội dung gửi lên, chọn **Schema** để xem tên trường, kiểu và trường bắt buộc. **Example Value** minh họa cấu trúc. Với `multipart/form-data`, Swagger cho chọn tệp nếu endpoint nhận tệp. |
| **Responses** | Đây là hợp đồng phản hồi theo mã HTTP. Mở **Schema** để xem dữ liệu có thể nhận, kể cả trường có thể nhận `null`. Kiểm tra loại nội dung khi API trả tệp, chẳng hạn API-83 có PDF và Excel. |
| **Server response** | Sau khi bấm **Execute**, đây là mã HTTP, nội dung và header **thực tế** từ backend. **Request URL** cho biết chính xác Swagger đã gọi địa chỉ nào. |

Để thử **API-12**, bấm **Try it out**, nhập `page = 1`, `limit = 10`, rồi bấm **Execute**. Swagger gửi `GET /api/v1/public/races?page=1&limit=10`. Với database mới hoặc chưa có giải hiển thị công khai, bạn có thể nhận được phản hồi `200` như sau.

```json
{
  "items": [],
  "page": 1,
  "limit": 10,
  "total": 0
}
```

Khi `items` có dữ liệu, lấy `maGiai` của một phần tử và dùng ở **API-13** để xem chi tiết giải. Các lệnh tạo, sửa, xóa hoặc thanh toán trong **Try it out** thực sự gọi backend đang chạy, vì vậy hãy dùng database phát triển để thử.

## 3. Gọi operation cần đăng nhập

1. Nếu đã có tài khoản được xác thực, chuyển đến bước 3. Để tạo tài khoản thử, mở nhóm **Auth**, gọi **API-01** với dữ liệu theo **Request body**.
2. Khi dùng `MAIL_MODE=local` và `MAIL_WORKER_ENABLED=true`, mở thư xác thực dạng JSON trong `sprinthub-server/.local-mail/`. Lấy giá trị sau `#token=` trong trường `link`, nhập vào trường `token` của **API-02** và bấm **Execute**. Nếu dùng Brevo, lấy token từ liên kết trong email đã nhận.
3. Gọi **API-04** (`POST /api/v1/auth/login`) với email và mật khẩu. Sao chép trường `accessToken` trong **Server response**.
4. Bấm **Authorize** ở đầu trang, tìm mục **bearer**, dán **chỉ giá trị** `accessToken`, bấm **Authorize** rồi **Close**. Swagger tự thêm tiền tố `Bearer` vào header `Authorization`.
5. Mở nhóm **Users**, gọi **API-09** (`GET /api/v1/users/me/profile`). Phản hồi `200` chứa hồ sơ của tài khoản vừa đăng nhập. Khi access token hết hạn, dùng **API-05** để đổi refresh token hoặc đăng nhập lại rồi cập nhật token trong **Authorize**.

### Quyền truy cập và header theo nghiệp vụ

- **API-89** cho phép cả khách và người đăng nhập. Khách xem các phiên bản `PUBLISHED` của giải hiển thị công khai. Chủ giải hoặc nhân sự chuyên môn đang có quyền `VIEW_PROVISIONAL_RESULTS` ở giải đó được xem thêm phiên bản nội bộ. Để thử nhánh khách sau khi đã nhập token, chọn **Authorize → Logout** ở mục **bearer**. Gửi token sai trả `401`.
- Với operation RFID yêu cầu **stationKey**, dùng khóa của trạm ở mục **stationKey** trong **Authorize**. Swagger gửi giá trị qua header `X-Station-Api-Key`.
- Với operation yêu cầu **Idempotency-Key**, điền header theo mô tả của operation. Ví dụ, API-38 dùng UUID v4. Khi gửi lại cùng một thao tác với cùng nội dung, dùng lại khóa cũ. Khi bắt đầu thao tác mới, dùng khóa mới.

Trong **Server response**, `200` là thành công, `201` thường dùng khi tạo dữ liệu, `202` là đã tiếp nhận xử lý. Ví dụ, API-86 trả mã lô tạo chứng nhận để theo dõi qua API-87. Khi gặp lỗi, đọc `code` và `message` trong **Server response**. `400` thường do dữ liệu đầu vào, `401` do xác thực, `403` do thiếu quyền và `409` do xung đột với trạng thái hiện tại. Trường `requestId` giúp đối chiếu lỗi với log backend.

## 4. Tìm API theo nghiệp vụ

| Mã API | Phạm vi |
| --- | --- |
| 01–11 | Tài khoản, xác thực email, phiên đăng nhập và hồ sơ |
| 12–21 | Khám phá giải, quản lý giải và hồ sơ phê duyệt |
| 22–37 | Cự ly, nhóm tuổi, đường chạy, trạm, wave và phân công nhân sự |
| 38–44 | Đăng ký cá nhân/nhóm và thanh toán |
| 45–55 | Duyệt đăng ký, đối soát, cấp BIB, chip và phát race-kit |
| 56–64 | Điều hành thi đấu, giờ xuất phát, đọc và đồng bộ RFID |
| 65–77 | Tính thành tích, duyệt bảng, khiếu nại và hiệu chỉnh kết quả |
| 78–90 | Thông báo, thống kê, chứng nhận, lịch sử phiên bản và tra cứu kết quả |
| 91–95 | Kết quả nội bộ, khóa và thông tin trạm RFID |
| 96–101 | Phân công, mật khẩu, mẫu chứng nhận, lịch sử thông báo và phát kit |
| 102–104 | QR và tài khoản nhận tiền của BTC |
| 105–107 | Cấu hình, đăng nhập và liên kết Google |

## 5. Kiểm thử và chạy bản build

Các lệnh này chạy trong `sprinthub-server`.

```powershell
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run test:db
npm run build
npm run start:prod
```

`test:e2e` kiểm tra HTTP bằng ứng dụng NestJS với Prisma giả lập cho phần nền tảng và PostgreSQL/PGlite cục bộ cho luồng nghiệp vụ. `test:db` kiểm tra migration và ràng buộc SQL trên PGlite. `start:prod` chạy mã đã biên dịch trong `dist/`.

## 6. Cấu hình tích hợp và tệp cục bộ

- Mặc định, **email** thử được ghi vào `.local-mail/`. Để gửi thật, đặt `MAIL_MODE=brevo`, điền `BREVO_API_KEY` và địa chỉ người gửi đã xác minh vào `MAIL_FROM_EMAIL`.
- **Tài khoản** hỗ trợ email, xác minh và mật khẩu. Có thể bật nút Google ở trang đăng nhập và trong Hồ sơ bằng `GOOGLE_CLIENT_ID` của backend. Để trống biến này thì web ẩn nút và backend từ chối đăng nhập Google.
- **Đăng ký nhóm** qua Excel tạm ẩn trên web. API-39 vẫn hỗ trợ đại diện đã được phân quyền theo từng giải. Chức năng xuất báo cáo Excel vẫn hoạt động.
- **Chuyển khoản thủ công** yêu cầu chủ giải lưu tên ngân hàng và số tài khoản qua API-104 trước khi nhận đơn có phí. Số tài khoản là chuỗi gồm 1–34 chữ số để giữ số 0 đầu. BTC xác nhận người nhận, có thể tải thêm ảnh QR qua API-102. Đổi thông tin ngân hàng sẽ gỡ QR cũ. Giải kết thúc hoặc bị hủy trả 409 khi sửa các thông tin này. Hệ thống kiểm tra ảnh đọc được, BTC cần tự xác nhận tài khoản trong QR.
- **Nộp biên lai** dùng thông tin chuyển khoản trong đơn của VĐV qua API-41. VĐV chuyển trực tiếp cho BTC rồi gửi ảnh PNG, JPEG hoặc WebP tối đa 5 MiB qua API-44. BTC kiểm tra tiền về và đối soát. Đơn miễn phí không yêu cầu tài khoản ngân hàng hay biên lai.
- **VNPay** có nhãn “Đang phát triển” trên web, chưa thể chọn. API-42/43 vẫn giữ luồng Sandbox và IPN cho tích hợp đã cấu hình. Không cần thông tin VNPay khi chỉ dùng chuyển khoản thủ công.
- **Cấu hình giải** yêu cầu `dongYDieuKhoan: true` khi tạo hoặc sao chép (API-16/17). BTC cần tạo wave và cấu hình lại tài khoản nhận tiền, QR nếu cần cho giải sao chép.
- **Cập nhật DB** cần áp dụng đến `20261220000200_google_and_payment_account` trước khi chạy bản backend này, kể cả khi tắt Google. Giải cũ có QR vẫn cần BTC nhập thông tin ngân hàng. Lần lưu đầu sẽ gỡ QR cũ để BTC kiểm tra và tải lại nếu muốn.
- **Deploy** (Vercel, host back-end, Supabase) và danh sách biến môi trường: xem mục [Triển khai](../README.md#triển-khai-deploy) ở README gốc.
- Trong **Git**, hai README và `.env.example` được phép đưa lên repo. Thư mục `docs/`, `.local-mail/`, các tệp `.env`, `.env.local` và tài liệu làm việc được giữ tại máy. Các script, Prisma schema và migration SQL nằm trong mã nguồn dùng chung.

### Đăng nhập Google khi chạy tại máy

1. Tạo OAuth client loại **Web application** trong Google Cloud. Trong **Authorized JavaScript origins**, thêm hai dòng `http://localhost` và `http://localhost:3000`. Nếu đổi cổng Next.js, thay 3000 bằng cổng thực tế. Khi triển khai, thêm origin HTTPS chính xác của giao diện.
2. Giữ **Authorized redirect URIs** trống. SprintHub nhận ID token qua hàm JavaScript của nút đăng nhập. Trình duyệt gửi token về backend qua đường dẫn cùng origin `/api/v1/auth/google/login` hoặc `/api/v1/auth/google/link`. Xem [hướng dẫn cấu hình Google Identity Services](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid).
3. Lưu Client ID vào `sprinthub-server/.env.local` dưới dạng `GOOGLE_CLIENT_ID=...apps.googleusercontent.com` rồi khởi động lại NestJS. Luồng này chỉ cần Client ID. Giữ kín Client Secret. Không đưa tệp JSON của Google vào Git.
4. Mở `http://localhost:3000/dang-nhap`. Nút Google lấy cấu hình và nonce qua API-105. Backend [xác minh ID token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), kiểm tra nonce theo cookie trình duyệt rồi tạo phiên SprintHub.
5. Với email đã có tài khoản, đăng nhập bằng mật khẩu, vào **Trang của tôi → Hồ sơ và tài khoản → Liên kết Google** và chọn đúng địa chỉ đó một lần. Nếu quên mật khẩu, đặt lại qua email trước. Các lần sau Google đăng nhập vào cùng tài khoản, giữ vai trò và lịch sử. Với địa chỉ mới thuộc Gmail hoặc Workspace đã xác minh, hệ thống tạo một VĐV. Các địa chỉ khác cần đăng ký, xác minh hộp thư rồi liên kết.

## 7. Demo RFID trên một laptop

Dùng Node.js 24 và chuẩn bị thư viện bằng `npm ci --include=dev` trong `sprinthub-server`. Chạy thử một lần khi còn Internet để chuẩn bị Prisma trên máy. Từ **thư mục gốc của repo** chạy:

```powershell
npm --prefix sprinthub-server run demo:rfid
```

Lệnh tạo một giải mới trong PostgreSQL nhúng (PGlite), mở NestJS và ba decoder trên localhost. Terminal in URL thảm, Swagger và đường dẫn `ket-qua.html`. Nhấn Enter tại từng mốc, dùng F5 ở trang kết quả. Để kiểm tra tự động, thêm `-- --auto`. Để sử dụng PostgreSQL native đã cài, thêm `-- --pg-bin "đường dẫn tới thư mục bin của PostgreSQL"`. Mỗi lần chạy giữ một thư mục riêng dưới `sprinthub-rfid/.local-data/rehearsals/`.
