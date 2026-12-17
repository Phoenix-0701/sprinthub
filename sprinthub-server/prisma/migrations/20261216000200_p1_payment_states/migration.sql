-- Captured money that cannot settle a canceled/rejected registration.
ALTER TYPE "TransactionStatus" ADD VALUE 'PAID_REFUND_REQUIRED';
ALTER TYPE "RefundReason" ADD VALUE 'DISTANCE_CANCELED';
ALTER TYPE "RefundReason" ADD VALUE 'ORDER_CANCELED';
