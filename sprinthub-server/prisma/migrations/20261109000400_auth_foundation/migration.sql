BEGIN;

-- CreateEnum
CREATE TYPE "AuthTokenPurpose" AS ENUM ('VERIFY_EMAIL', 'RESET_PASSWORD');

-- CreateEnum
CREATE TYPE "StaffInvitationStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REVOKED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "StaffDutyType" AS ENUM ('KIT_COUNTER', 'CHECKPOINT_STATION');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "password_changed_at" TIMESTAMP(3),
ADD COLUMN     "password_hash" TEXT,
ALTER COLUMN "account_status" SET DEFAULT 'PENDING_VERIFICATION';

-- AlterTable
ALTER TABLE "staff_assignments" ADD COLUMN     "assigned_zone" TEXT,
ADD COLUMN     "duty_type" "StaffDutyType";

-- CreateTable
CREATE TABLE "auth_sessions" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoke_reason" TEXT,
    "user_agent" TEXT,
    "ip_address" VARCHAR(45),

    CONSTRAINT "auth_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "refresh_tokens" (
    "id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "refresh_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "auth_tokens" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "purpose" "AuthTokenPurpose" NOT NULL,
    "email" TEXT NOT NULL,
    "token_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "auth_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_invitations" (
    "id" TEXT NOT NULL,
    "race_id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "StaffRoleTitle" NOT NULL,
    "granted_rights" "SpecialistPermissionCode"[] DEFAULT ARRAY[]::"SpecialistPermissionCode"[],
    "duty_type" "StaffDutyType",
    "assigned_zone" TEXT,
    "status" "StaffInvitationStatus" NOT NULL DEFAULT 'PENDING',
    "token_hash" VARCHAR(64) NOT NULL,
    "invited_by_organizer_id" TEXT NOT NULL,
    "accepted_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "staff_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_invitation_checkpoints" (
    "invitation_id" TEXT NOT NULL,
    "checkpoint_id" TEXT NOT NULL,

    CONSTRAINT "staff_invitation_checkpoints_pkey" PRIMARY KEY ("invitation_id","checkpoint_id")
);

-- CreateIndex
CREATE INDEX "auth_sessions_user_id_revoked_at_idx" ON "auth_sessions"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "auth_sessions_expires_at_idx" ON "auth_sessions"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "refresh_tokens_token_hash_key" ON "refresh_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "refresh_tokens_session_id_idx" ON "refresh_tokens"("session_id");

-- CreateIndex
CREATE INDEX "refresh_tokens_expires_at_idx" ON "refresh_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "auth_tokens_token_hash_key" ON "auth_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "auth_tokens_user_id_purpose_idx" ON "auth_tokens"("user_id", "purpose");

-- CreateIndex
CREATE INDEX "auth_tokens_expires_at_idx" ON "auth_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "staff_invitations_token_hash_key" ON "staff_invitations"("token_hash");

-- CreateIndex
CREATE INDEX "staff_invitations_race_id_status_idx" ON "staff_invitations"("race_id", "status");

-- CreateIndex
CREATE INDEX "staff_invitations_email_status_idx" ON "staff_invitations"("email", "status");

-- CreateIndex
CREATE INDEX "staff_invitations_status_expires_at_idx" ON "staff_invitations"("status", "expires_at");

-- CreateIndex
CREATE INDEX "staff_invitation_checkpoints_checkpoint_id_idx" ON "staff_invitation_checkpoints"("checkpoint_id");

-- AddForeignKey
ALTER TABLE "auth_sessions" ADD CONSTRAINT "auth_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "auth_sessions"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "auth_tokens" ADD CONSTRAINT "auth_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invitations" ADD CONSTRAINT "staff_invitations_race_id_fkey" FOREIGN KEY ("race_id") REFERENCES "races"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invitations" ADD CONSTRAINT "staff_invitations_invited_by_organizer_id_fkey" FOREIGN KEY ("invited_by_organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invitations" ADD CONSTRAINT "staff_invitations_accepted_by_user_id_fkey" FOREIGN KEY ("accepted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invitation_checkpoints" ADD CONSTRAINT "staff_invitation_checkpoints_invitation_id_fkey" FOREIGN KEY ("invitation_id") REFERENCES "staff_invitations"("id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "staff_invitation_checkpoints" ADD CONSTRAINT "staff_invitation_checkpoints_checkpoint_id_fkey" FOREIGN KEY ("checkpoint_id") REFERENCES "checkpoints"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Extra PostgreSQL constraints that Prisma 6 cannot express in schema.prisma.
-- Refuse ambiguous legacy identities rather than merge accounts automatically.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM users GROUP BY lower(btrim(email)) HAVING count(*) > 1) THEN
    RAISE EXCEPTION 'Duplicate normalized user emails: reconcile accounts before auth migration';
  END IF;
END $$;
CREATE UNIQUE INDEX users_email_normalized_key ON users (lower(btrim(email)));

ALTER TABLE users ADD CONSTRAINT users_password_hash_nonempty
  CHECK (password_hash IS NULL OR length(btrim(password_hash)) > 0);

ALTER TABLE auth_sessions
  ADD CONSTRAINT auth_sessions_expiry_check CHECK (expires_at > created_at),
  ADD CONSTRAINT auth_sessions_revocation_check CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  ADD CONSTRAINT auth_sessions_last_used_check CHECK (last_used_at IS NULL OR last_used_at >= created_at);

ALTER TABLE refresh_tokens
  ADD CONSTRAINT refresh_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT refresh_tokens_expiry_check CHECK (expires_at > created_at),
  ADD CONSTRAINT refresh_tokens_consumed_check CHECK (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)),
  ADD CONSTRAINT refresh_tokens_revoked_check CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  ADD CONSTRAINT refresh_tokens_terminal_check CHECK (consumed_at IS NULL OR revoked_at IS NULL);
-- Expired tokens must be consumed/revoked before replacing them; time is not an index predicate.
CREATE UNIQUE INDEX refresh_tokens_one_live_per_session ON refresh_tokens(session_id)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

ALTER TABLE auth_tokens
  ADD CONSTRAINT auth_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT auth_tokens_email_check CHECK (email = lower(btrim(email)) AND length(email) > 0),
  ADD CONSTRAINT auth_tokens_expiry_check CHECK (expires_at > created_at),
  ADD CONSTRAINT auth_tokens_consumed_check CHECK (consumed_at IS NULL OR (consumed_at >= created_at AND consumed_at < expires_at)),
  ADD CONSTRAINT auth_tokens_revoked_check CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  ADD CONSTRAINT auth_tokens_terminal_check CHECK (consumed_at IS NULL OR revoked_at IS NULL);
CREATE UNIQUE INDEX auth_tokens_one_live_per_purpose ON auth_tokens(user_id, purpose)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

ALTER TABLE staff_invitations
  ADD CONSTRAINT staff_invitations_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT staff_invitations_email_check CHECK (email = lower(btrim(email)) AND length(email) > 0),
  ADD CONSTRAINT staff_invitations_expiry_check CHECK (expires_at > created_at),
  ADD CONSTRAINT staff_invitations_role_check CHECK (
    (role = 'TECHNICAL_SPECIALIST' AND duty_type IS NULL AND assigned_zone IS NULL)
    OR (role = 'FIELD_STAFF' AND duty_type IS NOT NULL AND cardinality(granted_rights) = 0)
  ),
  ADD CONSTRAINT staff_invitations_rights_check CHECK (
    granted_rights IS NOT NULL AND array_position(granted_rights, NULL) IS NULL
  ),
  ADD CONSTRAINT staff_invitations_lifecycle_check CHECK (
    (status = 'ACCEPTED' AND accepted_by_user_id IS NOT NULL AND accepted_at IS NOT NULL
      AND accepted_at >= created_at AND accepted_at < expires_at AND revoked_at IS NULL)
    OR (status = 'REVOKED' AND accepted_by_user_id IS NULL AND accepted_at IS NULL
      AND revoked_at IS NOT NULL AND revoked_at >= created_at)
    OR (status IN ('PENDING', 'EXPIRED') AND accepted_by_user_id IS NULL AND accepted_at IS NULL AND revoked_at IS NULL)
  );
CREATE UNIQUE INDEX staff_invitations_one_pending_per_email ON staff_invitations(race_id, email)
  WHERE status = 'PENDING';

COMMIT;
