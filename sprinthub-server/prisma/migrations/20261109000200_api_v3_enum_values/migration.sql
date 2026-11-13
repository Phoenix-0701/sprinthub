-- Separate commit before new enum values are used in checks/indexes. PostgreSQL 12+.
ALTER TYPE "OrderPaymentStatus" ADD VALUE 'PAYMENT_REJECTED';
ALTER TYPE "OrderPaymentStatus" ADD VALUE 'PAID_WAITLIST_OR_REFUND';
ALTER TYPE "OrderPaymentStatus" ADD VALUE 'PARTIALLY_REFUNDED';
ALTER TYPE "TransactionStatus" ADD VALUE 'EXPIRED';
ALTER TYPE "TransactionStatus" ADD VALUE 'REJECTED';
ALTER TYPE "TransactionStatus" ADD VALUE 'AMOUNT_MISMATCH_HOLD';
ALTER TYPE "TransactionStatus" ADD VALUE 'PAID_OVER_CAPACITY';
ALTER TYPE "TransactionStatus" ADD VALUE 'OVERPAID_REFUND_REQUIRED';
ALTER TYPE "ComplaintStatus" ADD VALUE 'PENDING_CORRECTION';
