-- Ảnh QR nhận tiền do BTC tải lên; Sprinthub không giữ tiền.
ALTER TABLE "races" ADD COLUMN "payment_qr_image" TEXT;
