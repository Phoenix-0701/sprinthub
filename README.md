# SprintHub

SprintHub hỗ trợ tổ chức giải chạy bộ, từ đăng ký, thanh toán, cấp BIB và chip RFID đến ghi nhận thời gian, xếp hạng và cấp chứng nhận.

| Thư mục | Nội dung |
| --- | --- |
| [sprinthub-server](sprinthub-server/) | Backend NestJS, Prisma và PostgreSQL |
| [sprinthub-client](sprinthub-client/) | Frontend Next.js |

Để bắt đầu với backend, xem [cách chạy backend, đọc một operation và gọi thử API bằng Swagger UI](sprinthub-server/README.md). Hướng dẫn có ví dụ tìm giải khi chưa đăng nhập và xem hồ sơ bằng Bearer token.

## Triển khai (Deploy)

Bố trí: front-end Next.js trên **Vercel**; back-end NestJS trên một dịch vụ chạy Node lâu dài (Render, Railway, Fly.io…); PostgreSQL trên **Supabase**. Trình duyệt chỉ gọi domain Vercel: Next chuyển `/api/v1/*` sang back-end, nên không gọi thẳng back-end từ trình duyệt.

Chỉ ghi tên biến ở đây, không đưa giá trị bí mật vào Git.

**Front-end (Vercel, Environment Variables)**

| Biến | Giá trị production | Ghi chú |
| --- | --- | --- |
| `API_ORIGIN` | `https://<back-end>` (không có `/api/v1`) | Đích rewrite trong `next.config.ts`; mặc định `http://localhost:3001` |

**Back-end**

| Biến | Giá trị production | Ghi chú |
| --- | --- | --- |
| `NODE_ENV` | `production` | Bắt buộc các biến bên dưới phải có, không dùng mặc định localhost |
| `FRONTEND_URL` | `https://<domain Vercel>` | Gốc link trong email: xác thực tài khoản, đặt lại mật khẩu, lời mời nhân sự |
| `CORS_ORIGINS` | `https://<domain Vercel>` (nhiều domain cách nhau dấu phẩy) | Mặc định dev là `http://localhost:3000` |
| `TRUST_PROXY_HOPS` | `1` (sau proxy của host) | Để giới hạn tốc độ và IP lấy đúng địa chỉ người dùng |
| `DATABASE_URL` | Chuỗi **pooled** của Supabase (cổng 6543, thêm `?pgbouncer=true`) | Prisma dùng khi chạy |
| `DIRECT_URL` | Chuỗi **direct** của Supabase (cổng 5432) | Prisma dùng khi migrate |
| `AUTH_JWT_SECRET`, `AUTH_MAIL_KEY` | Hai chuỗi ngẫu nhiên 64 ký tự hex, khác nhau | Tạo mới cho production |
| `MAIL_MODE` | `brevo` | `local` bị từ chối khi `NODE_ENV=production` |
| `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | Lấy từ tài khoản Brevo; email gửi phải đã xác minh trên Brevo | |
| `MAIL_WORKER_ENABLED` | `true` | Tắt thì mail nằm trong hàng đợi, không gửi |
| `RESULT_CERT_BUCKET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RESULT_CERT_FONT_PATH` | Theo Supabase Storage | Lưu PDF chứng nhận |
| `PORT`, `HOST` | Theo host (thường `HOST=0.0.0.0`) | |
| `SWAGGER_ENABLED` | `false` nếu không muốn công khai `/docs` | |

`VNP_TMN_CODE`, `VNP_HASH_SECRET`, `VNP_RETURN_URL` không cần: giao diện đã bỏ VNPAY, BTC nhận tiền qua mã QR ngân hàng của họ.

**Các bước**

1. Tạo project Supabase, lấy chuỗi kết nối pooled và direct.
2. Trên máy hoặc CI, với `DATABASE_URL`/`DIRECT_URL` của production: `cd sprinthub-server`, `npx prisma migrate deploy`. Không dùng `migrate dev` hay `migrate reset` trên production.
3. Seed dữ liệu mẫu nếu cần (tùy chọn): `node scripts/seed-giai-da-dien-ra.mjs`.
4. Deploy back-end với các biến trên; build `npm ci && npm run build`, chạy `npm run start:prod`. Kiểm tra `https://<back-end>/api/v1/health` trả 200.
5. Deploy front-end trên Vercel (root `sprinthub-client`), đặt `API_ORIGIN`.
6. Kiểm tra cuối: đăng ký một tài khoản thật, mở mail xác thực và chắc chắn link mở **domain Vercel** chứ không phải `localhost`; thử quên mật khẩu; đăng nhập và tải trang giải.
