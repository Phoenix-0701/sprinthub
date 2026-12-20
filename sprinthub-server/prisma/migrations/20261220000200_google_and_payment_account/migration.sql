-- Existing accounts keep email sign-in. Only an explicit Google flow can bind a subject.
BEGIN;
ALTER TABLE "users" ADD COLUMN "google_subject" VARCHAR(255);
CREATE UNIQUE INDEX "users_google_subject_key" ON "users"("google_subject");
ALTER TABLE "users" ADD CONSTRAINT "users_google_subject_nonempty"
  CHECK ("google_subject" IS NULL OR length(btrim("google_subject")) > 0);

-- Preserve leading zeroes. No bank data is inferred from an old QR or contact details.
ALTER TABLE "races"
  ADD COLUMN "payment_bank_name" VARCHAR(120),
  ADD COLUMN "payment_account_number" VARCHAR(34),
  ADD CONSTRAINT "races_payment_account_pair" CHECK (
    ("payment_bank_name" IS NULL AND "payment_account_number" IS NULL)
    OR ("payment_bank_name" IS NOT NULL AND "payment_account_number" IS NOT NULL
        AND length(btrim("payment_bank_name")) > 0 AND "payment_account_number" ~ '^[0-9]{1,34}$')
  );
COMMIT;
