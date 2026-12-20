# SprintHub

SprintHub hỗ trợ tổ chức giải chạy bộ, từ đăng ký, thanh toán, cấp BIB và chip RFID đến ghi nhận thời gian, xếp hạng và cấp chứng nhận.

| Thư mục | Nội dung |
| --- | --- |
| [sprinthub-server](sprinthub-server/) | Backend NestJS, Prisma và PostgreSQL |
| [sprinthub-client](sprinthub-client/) | Frontend Next.js |

Để bắt đầu với backend, xem [cách chạy backend, đọc một operation và gọi thử API bằng Swagger UI](sprinthub-server/README.md). Hướng dẫn có ví dụ tìm giải khi chưa đăng nhập và xem hồ sơ bằng Bearer token.

## Triển khai (Deploy)

### Thứ tự triển khai lần đầu

1. Push cùng phiên bản frontend, backend và toàn bộ migration lên GitHub. Kiểm tra cả hai dịch vụ dùng đúng nhánh và commit. Tách khóa riêng và file `.env` khỏi Git.
2. Import repo ở [Vercel](https://vercel.com/docs/monorepos). Chọn Root Directory `sprinthub-client`, Next.js và Node 24.x. Cài bằng `npm ci`, build `npm run build` và giữ Output Directory mặc định. Chọn đúng nhánh trong **Settings → Environments → Production → Branch Tracking**. Nếu chưa có địa chỉ API, tạm đặt `API_ORIGIN=https://api.invalid` để lấy tên miền Production. Chưa đăng nhập hoặc gửi biểu mẫu ở bước này.
3. Tạo [Web Service trên Render](https://render.com/docs/web-services). Chọn cùng repo và nhánh, Root Directory `sprinthub-server`, runtime Node, Build Command `npm ci --include=dev && npm run prisma:generate && npm run build`, Start Command `npm run start:prod` và Health Check Path `/api/v1/health/ready`. Điền biến theo bảng bên dưới.
4. Khi Render trả HTTP 200 tại `/api/v1/health/ready`, đặt `API_ORIGIN` thật ở Vercel và [redeploy Production](https://vercel.com/docs/environment-variables/managing-environment-variables). Next.js đọc biến này lúc build và chuyển tiếp `/api/v1/*` sang Render.
5. Mở `/api/v1/health/ready` và `/api/v1/public/races` trên domain web. Kiểm tra email xác thực, đặt lại mật khẩu, Google nếu bật và thông tin chuyển khoản của giải thử.

### Biến của Vercel

Chỉ khai báo `API_ORIGIN` cho ứng dụng, dạng `https://<ten-dich-vu>.onrender.com`. Bỏ dấu `/` cuối và phần `/api/v1`. Các khóa riêng của backend chỉ đặt trên Render.

### Biến của Render

| Key | Giá trị và lưu ý |
| --- | --- |
| `NODE_ENV`, `NODE_VERSION` | `production` và phiên bản Node 24.x đã kiểm thử |
| `HOST`, `PORT` | `0.0.0.0` và để Render cấp cổng |
| `FRONTEND_URL`, `CORS_ORIGINS` | Cùng origin HTTPS cố định của web Vercel, không có dấu `/` cuối. CORS hỗ trợ nhiều origin phân tách bằng dấu phẩy |
| `DATABASE_URL` | [Supabase Transaction pooler](https://supabase.com/docs/guides/database/prisma) cổng 6543, thêm `pgbouncer=true` |
| `DIRECT_URL` | Session pooler cổng 5432 cùng database cho Prisma Migrate |
| `AUTH_JWT_SECRET`, `AUTH_MAIL_KEY` | Hai chuỗi khác nhau, mỗi chuỗi 64 ký tự hex. Giữ khóa giải mã thư phù hợp với dữ liệu trong hàng đợi |
| `MAIL_MODE`, `MAIL_WORKER_ENABLED` | `brevo` và `true`. Cờ worker điều khiển cả email và tác vụ kết quả |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | API key gửi thư giao dịch, sender đã xác minh và `SprintHub` |
| `GOOGLE_CLIENT_ID` | Tùy chọn. Khi bật, thêm origin HTTPS của web trong Google Cloud. Xem [cách cấu hình Google](sprinthub-server/README.md#đăng-nhập-google-khi-chạy-tại-máy) |
| `SWAGGER_ENABLED`, `REQUEST_LOG_ENABLED` | `false` để ẩn Swagger và `true` để ghi log request |
| `RATE_LIMIT_MAX`, `HEALTH_DATABASE_TIMEOUT_MS` | `120` và `3000` |
| `TRUST_PROXY_HOPS` | Chỉ tin số bước proxy đã xác minh, mặc định `0`. Kiểm tra giới hạn IP khi gọi thẳng và qua Vercel |
| `RESULT_CERT_BUCKET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Bỏ qua khi lưu PDF trong DB. Chỉ dùng bộ ba này khi chọn Storage riêng tư |
| `RESULT_CERT_FONT_PATH` | Đường dẫn tới font TTF có tiếng Việt trên máy chủ nếu thiếu DejaVu Sans |

Tải [chứng chỉ gốc Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement) đúng dự án và thêm nội dung PEM dưới tên `supabase-ca.crt` trong [Secret Files của Render](https://render.com/docs/configure-environment-variables). Với Prisma 6, thêm `sslmode=require&sslaccept=strict&sslcert=/etc/secrets/supabase-ca.crt` vào query của cả hai URL trên Render. Dùng `?` trước tham số đầu, `&` giữa các tham số. Khi chạy CLI trên máy khác, dùng đường dẫn chứng chỉ của máy đó.

Với DB mới hoặc khi có migration mới đã được duyệt, xác nhận đúng đích và chạy `npm run prisma:deploy` từ `sprinthub-server` trên máy quản trị hoặc CI trước khi chạy backend mới. Kiểm tra bằng `npx prisma migrate status`. Không chạy reset, push schema trực tiếp, migrate dev hoặc seed mẫu trên production.

[Render Free](https://render.com/docs/free) có thể ngủ sau 15 phút thiếu lưu lượng vào, làm chậm email, chứng nhận và xử lý khiếu nại. Chọn tiến trình luôn chạy cho thời gian thi đấu.

### Phạm vi bản web

- Dùng email và mật khẩu, có thể bật [đăng nhập Google](sprinthub-server/README.md#đăng-nhập-google-khi-chạy-tại-máy) bằng Client ID. Email đã có tài khoản phải đăng nhập bằng mật khẩu rồi liên kết Google trong hồ sơ một lần.
- Đăng ký cá nhân trên web. Tạm ẩn nhập nhóm bằng Excel. API-39 vẫn hỗ trợ đại diện có quyền.
- Mỗi giải thu phí cần tên ngân hàng và số tài khoản của BTC. Ảnh QR là tùy chọn. VĐV chuyển tiền cho BTC, nộp biên lai PNG, JPEG hoặc WebP tối đa 5 MiB để BTC đối soát. Giải miễn phí không cần thông tin ngân hàng.
- VNPay hiển thị “Đang phát triển” và chưa thể chọn. API-42/43 giữ tích hợp Sandbox. Chuyển khoản thủ công không cần cấu hình VNPay.
- Trước khi chạy backend mới, áp dụng cả migration `20261220000200_google_and_payment_account`. Với giải cũ thu phí, BTC cần nhập thông tin ngân hàng và tải lại QR nếu muốn dùng.
