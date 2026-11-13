-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('PENDING_VERIFICATION', 'ACTIVE', 'LOCKED', 'INACTIVE');

-- CreateEnum
CREATE TYPE "Gender" AS ENUM ('MALE', 'FEMALE', 'OTHER');

-- CreateEnum
CREATE TYPE "StaffRoleTitle" AS ENUM ('TECHNICAL_SPECIALIST', 'FIELD_STAFF');

-- CreateEnum
CREATE TYPE "SpecialistPermissionCode" AS ENUM ('VIEW_PROVISIONAL_RESULTS', 'VERIFY_ANOMALIES', 'CONFIRM_DNS_DNF_DSQ', 'HANDLE_COMPLAINTS', 'VIEW_STATISTICS');

-- CreateEnum
CREATE TYPE "RaceStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'OPEN_REGISTRATION', 'CLOSED_REGISTRATION', 'IN_PROGRESS', 'COMPLETED', 'CANCELED');

-- CreateEnum
CREATE TYPE "ApprovalDossierStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "AssignmentStatus" AS ENUM ('INVITED', 'ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "WaveStatus" AS ENUM ('SCHEDULED', 'READY', 'RUNNING', 'COMPLETED', 'CANCELED');

-- CreateEnum
CREATE TYPE "CheckpointType" AS ENUM ('START', 'CP', 'FINISH');

-- CreateEnum
CREATE TYPE "OrderPaymentStatus" AS ENUM ('UNPAID', 'PAYMENT_PENDING', 'PAID', 'REFUNDED', 'CANCELED');

-- CreateEnum
CREATE TYPE "OrderApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELED');

-- CreateEnum
CREATE TYPE "RaceKitStatus" AS ENUM ('NOT_COLLECTED', 'RACE_KIT_COLLECTED');

-- CreateEnum
CREATE TYPE "TransactionStatus" AS ENUM ('PAYMENT_PENDING', 'SUCCESS', 'FAILED', 'CANCELED');

-- CreateEnum
CREATE TYPE "RfidChipStatus" AS ENUM ('AVAILABLE', 'ASSIGNED', 'LOST', 'DAMAGED', 'RETIRED');

-- CreateEnum
CREATE TYPE "ScanSyncSource" AS ENUM ('RFID_READER_LIVE', 'RFID_READER_OFFLINE_SYNC', 'FILE_IMPORT', 'MANUAL_BACKUP');

-- CreateEnum
CREATE TYPE "PassageStatus" AS ENUM ('VALID', 'NEEDS_VERIFICATION', 'MANUALLY_ADDED', 'OVERRIDDEN', 'INVALID');

-- CreateEnum
CREATE TYPE "LeaderboardStatus" AS ENUM ('PROVISIONAL', 'VERIFIED', 'FINAL', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "CompetitionStatus" AS ENUM ('REGISTERED', 'STARTED', 'FINISHED', 'NEEDS_VERIFICATION', 'DNS_PROPOSED', 'DNF_PROPOSED', 'DNS', 'DNF', 'DSQ');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('VALID', 'REVOKED');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('OPEN', 'IN_REVIEW', 'NEED_INFO', 'ACCEPTED', 'REJECTED', 'EXPIRED_CLOSED');

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "email_verified_at" TIMESTAMP(3),
    "full_name" TEXT NOT NULL,
    "gender" "Gender",
    "date_of_birth" DATE,
    "phone" TEXT,
    "account_status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "emergency_contact_name" TEXT,
    "emergency_contact_phone" TEXT,
    "emergency_contact_relation" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizers" (
    "id" TEXT NOT NULL,

    CONSTRAINT "organizers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "runners" (
    "id" TEXT NOT NULL,
    "nationality" TEXT,
    "club" TEXT,

    CONSTRAINT "runners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "race_staff" (
    "id" TEXT NOT NULL,
    "title" "StaffRoleTitle" NOT NULL,

    CONSTRAINT "race_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "technical_specialists" (
    "id" TEXT NOT NULL,

    CONSTRAINT "technical_specialists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "specialist_permissions" (
    "specialist_id" TEXT NOT NULL,
    "permission" "SpecialistPermissionCode" NOT NULL,

    CONSTRAINT "specialist_permissions_pkey" PRIMARY KEY ("specialist_id","permission")
);

-- CreateTable
CREATE TABLE "field_staff" (
    "id" TEXT NOT NULL,
    "assigned_zone" TEXT,

    CONSTRAINT "field_staff_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "races" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "event_date" TIMESTAMP(3),
    "registration_deadline" TIMESTAMP(3),
    "organization_unit" TEXT,
    "status" "RaceStatus" NOT NULL DEFAULT 'DRAFT',
    "protest_deadline" TIMESTAMP(3),
    "complaint_window_hours" INTEGER NOT NULL DEFAULT 48,
    "organizer_id" TEXT NOT NULL,
    "source_race_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "races_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "races_complaint_window_hours_check" CHECK ("complaint_window_hours" > 0)
);

-- CreateTable
CREATE TABLE "approval_dossiers" (
    "race_id" TEXT NOT NULL,
    "dossier_code" TEXT NOT NULL,
    "status" "ApprovalDossierStatus" NOT NULL DEFAULT 'PENDING',
    "word_file_url" TEXT,
    "stamped_file_url" TEXT,
    "is_committed_100" BOOLEAN NOT NULL DEFAULT false,
    "confirmed_by_user_id" TEXT,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_dossiers_pkey" PRIMARY KEY ("race_id","dossier_code"),
    CONSTRAINT "approval_dossiers_approved_check" CHECK ("status" <> 'APPROVED' OR ("stamped_file_url" IS NOT NULL AND "is_committed_100" = true))
);

-- CreateTable
CREATE TABLE "staff_assignments" (
    "staff_id" TEXT NOT NULL,
    "race_id" TEXT NOT NULL,
    "invited_email" TEXT,
    "permission_status" "AssignmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "granted_rights" "SpecialistPermissionCode"[],
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "staff_assignments_pkey" PRIMARY KEY ("staff_id","race_id")
);

-- CreateTable
CREATE TABLE "staff_checkpoint_assignments" (
    "staff_id" TEXT NOT NULL,
    "race_id" TEXT NOT NULL,
    "checkpoint_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_checkpoint_assignments_pkey" PRIMARY KEY ("staff_id","checkpoint_id")
);

-- CreateTable
CREATE TABLE "race_distances" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "distance_km" DOUBLE PRECISION NOT NULL,
    "entry_fee" DECIMAL(12,2) NOT NULL,
    "capacity" INTEGER,
    "min_age" INTEGER,
    "gpx_file_url" TEXT,
    "race_id" TEXT NOT NULL,

    CONSTRAINT "race_distances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "race_distances_distance_km_check" CHECK ("distance_km" > 0),
    CONSTRAINT "race_distances_entry_fee_check" CHECK ("entry_fee" >= 0),
    CONSTRAINT "race_distances_capacity_check" CHECK ("capacity" IS NULL OR "capacity" > 0),
    CONSTRAINT "race_distances_min_age_check" CHECK ("min_age" IS NULL OR "min_age" >= 0)
);

-- CreateTable
CREATE TABLE "age_groups" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "min_age" INTEGER NOT NULL,
    "max_age" INTEGER NOT NULL,
    "gender_category" "Gender",
    "distance_id" TEXT NOT NULL,

    CONSTRAINT "age_groups_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "age_groups_age_bounds_check" CHECK ("min_age" >= 0 AND "max_age" >= "min_age")
);

-- CreateTable
CREATE TABLE "start_waves" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL DEFAULT 'Wave 1',
    "scheduled_start_time" TIMESTAMP(3),
    "gun_start_time" TIMESTAMP(3),
    "status" "WaveStatus" NOT NULL DEFAULT 'SCHEDULED',
    "distance_id" TEXT NOT NULL,

    CONSTRAINT "start_waves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkpoints" (
    "id" TEXT NOT NULL,
    "name" TEXT,
    "sequence_order" INTEGER NOT NULL,
    "cumulative_distance_km" DOUBLE PRECISION NOT NULL,
    "checkpoint_type" "CheckpointType" NOT NULL,
    "cutoff_duration_seconds" INTEGER,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT true,
    "distance_id" TEXT NOT NULL,

    CONSTRAINT "checkpoints_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "checkpoints_sequence_order_check" CHECK ("sequence_order" >= 0),
    CONSTRAINT "checkpoints_cumulative_distance_check" CHECK ("cumulative_distance_km" >= 0),
    CONSTRAINT "checkpoints_cutoff_duration_check" CHECK ("cutoff_duration_seconds" IS NULL OR "cutoff_duration_seconds" >= 0)
);

-- CreateTable
CREATE TABLE "registration_orders" (
    "id" TEXT NOT NULL,
    "race_id" TEXT NOT NULL,
    "shirt_size" TEXT,
    "bib_number" TEXT,
    "qr_code" TEXT,
    "payment_status" "OrderPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "approval_status" "OrderApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "race_kit_status" "RaceKitStatus" NOT NULL DEFAULT 'NOT_COLLECTED',
    "kit_collected_at" TIMESTAMP(3),
    "kit_issued_by_staff_id" TEXT,
    "checked_in_at" TIMESTAMP(3),
    "guardian_name" TEXT,
    "guardian_phone" TEXT,
    "guardian_relation" TEXT,
    "guardian_consent_verified_at" TIMESTAMP(3),
    "wave_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "registration_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registration_entries" (
    "registration_id" TEXT NOT NULL,
    "runner_id" TEXT NOT NULL,
    "distance_id" TEXT NOT NULL,

    CONSTRAINT "registration_entries_pkey" PRIMARY KEY ("registration_id","runner_id")
);

-- CreateTable
CREATE TABLE "bib_change_histories" (
    "id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "old_bib_number" TEXT,
    "new_bib_number" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "changed_by_user_id" TEXT NOT NULL,
    "changed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bib_change_histories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_transactions" (
    "id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "transaction_time" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "TransactionStatus" NOT NULL DEFAULT 'PAYMENT_PENDING',
    "registration_id" TEXT NOT NULL,

    CONSTRAINT "payment_transactions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "payment_transactions_amount_check" CHECK ("amount" >= 0)
);

-- CreateTable
CREATE TABLE "online_payments" (
    "transaction_id" TEXT NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "gateway_name" TEXT,

    CONSTRAINT "online_payments_pkey" PRIMARY KEY ("transaction_id")
);

-- CreateTable
CREATE TABLE "manual_bank_transfers" (
    "transaction_id" TEXT NOT NULL,
    "receipt_image_url" TEXT NOT NULL,
    "reconciled_by" TEXT,
    "reconciled_at" TIMESTAMP(3),

    CONSTRAINT "manual_bank_transfers_pkey" PRIMARY KEY ("transaction_id")
);

-- CreateTable
CREATE TABLE "rfid_chips" (
    "chip_id" TEXT NOT NULL,
    "status" "RfidChipStatus" NOT NULL DEFAULT 'AVAILABLE',
    "assigned_at" TIMESTAMP(3),

    CONSTRAINT "rfid_chips_pkey" PRIMARY KEY ("chip_id")
);

-- CreateTable
CREATE TABLE "chip_assignments" (
    "chip_id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "assigned_by_staff_id" TEXT NOT NULL,
    "assigned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "unassigned_at" TIMESTAMP(3),

    CONSTRAINT "chip_assignments_pkey" PRIMARY KEY ("chip_id","registration_id")
);

-- CreateTable
CREATE TABLE "raw_chip_reads" (
    "id" TEXT NOT NULL,
    "scan_code" TEXT NOT NULL,
    "chip_id" TEXT NOT NULL,
    "checkpoint_id" TEXT NOT NULL,
    "reader_id" TEXT,
    "device_timestamp" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_source" "ScanSyncSource" NOT NULL DEFAULT 'RFID_READER_LIVE',
    "is_duplicate" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "raw_chip_reads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "checkpoint_scans" (
    "chip_id" TEXT NOT NULL,
    "checkpoint_id" TEXT NOT NULL,
    "scan_code" TEXT NOT NULL,
    "raw_timestamp" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_source" "ScanSyncSource" NOT NULL DEFAULT 'RFID_READER_LIVE',
    "is_abnormal" BOOLEAN NOT NULL DEFAULT false,
    "passage_status" "PassageStatus" NOT NULL DEFAULT 'VALID',
    "selected_raw_read_id" TEXT,
    "verified_by_user_id" TEXT,
    "verification_note" TEXT,

    CONSTRAINT "checkpoint_scans_pkey" PRIMARY KEY ("chip_id","checkpoint_id")
);

-- CreateTable
CREATE TABLE "leaderboard_versions" (
    "id" TEXT NOT NULL,
    "version_number" INTEGER NOT NULL,
    "status" "LeaderboardStatus" NOT NULL DEFAULT 'PROVISIONAL',
    "published_at" TIMESTAMP(3),
    "is_force_finalized" BOOLEAN NOT NULL DEFAULT false,
    "finalize_reason" TEXT,
    "created_by_user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "distance_id" TEXT NOT NULL,

    CONSTRAINT "leaderboard_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leaderboard_versions_version_number_check" CHECK ("version_number" > 0)
);

-- CreateTable
CREATE TABLE "athlete_results" (
    "id" TEXT NOT NULL,
    "chip_time_seconds" INTEGER,
    "gun_time_seconds" INTEGER,
    "competition_status" "CompetitionStatus" NOT NULL DEFAULT 'REGISTERED',
    "gender_rank" INTEGER,
    "age_group_rank" INTEGER,
    "status_confirmed_by_id" TEXT,
    "status_reason" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "athlete_results_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "athlete_results_chip_time_check" CHECK ("chip_time_seconds" IS NULL OR "chip_time_seconds" >= 0),
    CONSTRAINT "athlete_results_gun_time_check" CHECK ("gun_time_seconds" IS NULL OR "gun_time_seconds" >= 0),
    CONSTRAINT "athlete_results_gender_rank_check" CHECK ("gender_rank" IS NULL OR "gender_rank" > 0),
    CONSTRAINT "athlete_results_age_group_rank_check" CHECK ("age_group_rank" IS NULL OR "age_group_rank" > 0)
);

-- CreateTable
CREATE TABLE "leaderboard_entries" (
    "athlete_result_id" TEXT NOT NULL,
    "leaderboard_version_id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,

    CONSTRAINT "leaderboard_entries_pkey" PRIMARY KEY ("athlete_result_id","leaderboard_version_id")
);

-- CreateTable
CREATE TABLE "e_certificates" (
    "id" TEXT NOT NULL,
    "pdf_file_url" TEXT,
    "validity_status" "CertificateStatus" NOT NULL DEFAULT 'VALID',
    "athlete_result_id" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "e_certificates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_orders" (
    "id" TEXT NOT NULL,
    "complaint_type" TEXT NOT NULL,
    "description" TEXT,
    "resolution_status" "ComplaintStatus" NOT NULL DEFAULT 'OPEN',
    "decision_reason" TEXT,
    "need_info_deadline" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "complaint_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_resolutions" (
    "complaint_id" TEXT NOT NULL,
    "athlete_result_id" TEXT NOT NULL,
    "specialist_id" TEXT,

    CONSTRAINT "complaint_resolutions_pkey" PRIMARY KEY ("complaint_id","athlete_result_id")
);

-- CreateTable
CREATE TABLE "complaint_evidences" (
    "complaint_id" TEXT NOT NULL,
    "evidence_file_url" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_evidences_pkey" PRIMARY KEY ("complaint_id","evidence_file_url")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor_user_id" TEXT,
    "reason" TEXT,
    "before_data" JSONB,
    "after_data" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "approval_dossiers_race_id_key" ON "approval_dossiers"("race_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_assignments_race_id_invited_email_key" ON "staff_assignments"("race_id", "invited_email");

-- CreateIndex
CREATE UNIQUE INDEX "race_distances_race_id_name_key" ON "race_distances"("race_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "checkpoints_distance_id_sequence_order_key" ON "checkpoints"("distance_id", "sequence_order");

-- CreateIndex
CREATE UNIQUE INDEX "registration_orders_qr_code_key" ON "registration_orders"("qr_code");

-- CreateIndex
CREATE UNIQUE INDEX "registration_orders_race_id_bib_number_key" ON "registration_orders"("race_id", "bib_number");

-- CreateIndex
CREATE UNIQUE INDEX "registration_entries_registration_id_key" ON "registration_entries"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "registration_entries_runner_id_distance_id_key" ON "registration_entries"("runner_id", "distance_id");

-- CreateIndex
CREATE UNIQUE INDEX "online_payments_idempotency_key_key" ON "online_payments"("idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "chip_assignments_chip_id_key" ON "chip_assignments"("chip_id");

-- CreateIndex
CREATE UNIQUE INDEX "chip_assignments_registration_id_key" ON "chip_assignments"("registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "raw_chip_reads_scan_code_key" ON "raw_chip_reads"("scan_code");

-- CreateIndex
CREATE INDEX "raw_chip_reads_chip_id_checkpoint_id_device_timestamp_idx" ON "raw_chip_reads"("chip_id", "checkpoint_id", "device_timestamp");

-- CreateIndex
CREATE UNIQUE INDEX "checkpoint_scans_scan_code_key" ON "checkpoint_scans"("scan_code");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_versions_distance_id_version_number_key" ON "leaderboard_versions"("distance_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_entries_athlete_result_id_key" ON "leaderboard_entries"("athlete_result_id");

-- CreateIndex
CREATE UNIQUE INDEX "leaderboard_entries_leaderboard_version_id_registration_id_key" ON "leaderboard_entries"("leaderboard_version_id", "registration_id");

-- CreateIndex
CREATE UNIQUE INDEX "e_certificates_athlete_result_id_key" ON "e_certificates"("athlete_result_id");

-- CreateIndex
CREATE UNIQUE INDEX "complaint_resolutions_complaint_id_key" ON "complaint_resolutions"("complaint_id");

-- CreateIndex
CREATE INDEX "audit_logs_entity_type_entity_id_idx" ON "audit_logs"("entity_type", "entity_id");

-- AddForeignKey
ALTER TABLE "organizers" ADD CONSTRAINT "organizers_id_fkey" FOREIGN KEY ("id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "runners" ADD CONSTRAINT "runners_id_fkey" FOREIGN KEY ("id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "race_staff" ADD CONSTRAINT "race_staff_id_fkey" FOREIGN KEY ("id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "technical_specialists" ADD CONSTRAINT "technical_specialists_id_fkey" FOREIGN KEY ("id") REFERENCES "race_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "specialist_permissions" ADD CONSTRAINT "specialist_permissions_specialist_id_fkey" FOREIGN KEY ("specialist_id") REFERENCES "technical_specialists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "field_staff" ADD CONSTRAINT "field_staff_id_fkey" FOREIGN KEY ("id") REFERENCES "race_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "races" ADD CONSTRAINT "races_organizer_id_fkey" FOREIGN KEY ("organizer_id") REFERENCES "organizers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "races" ADD CONSTRAINT "races_source_race_id_fkey" FOREIGN KEY ("source_race_id") REFERENCES "races"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_dossiers" ADD CONSTRAINT "approval_dossiers_race_id_fkey" FOREIGN KEY ("race_id") REFERENCES "races"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "race_staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_assignments" ADD CONSTRAINT "staff_assignments_race_id_fkey" FOREIGN KEY ("race_id") REFERENCES "races"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_checkpoint_assignments" ADD CONSTRAINT "staff_checkpoint_assignments_staff_id_fkey" FOREIGN KEY ("staff_id") REFERENCES "field_staff"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_checkpoint_assignments" ADD CONSTRAINT "staff_checkpoint_assignments_staff_id_race_id_fkey" FOREIGN KEY ("staff_id", "race_id") REFERENCES "staff_assignments"("staff_id", "race_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_checkpoint_assignments" ADD CONSTRAINT "staff_checkpoint_assignments_checkpoint_id_fkey" FOREIGN KEY ("checkpoint_id") REFERENCES "checkpoints"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "race_distances" ADD CONSTRAINT "race_distances_race_id_fkey" FOREIGN KEY ("race_id") REFERENCES "races"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "age_groups" ADD CONSTRAINT "age_groups_distance_id_fkey" FOREIGN KEY ("distance_id") REFERENCES "race_distances"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "start_waves" ADD CONSTRAINT "start_waves_distance_id_fkey" FOREIGN KEY ("distance_id") REFERENCES "race_distances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoints" ADD CONSTRAINT "checkpoints_distance_id_fkey" FOREIGN KEY ("distance_id") REFERENCES "race_distances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_orders" ADD CONSTRAINT "registration_orders_race_id_fkey" FOREIGN KEY ("race_id") REFERENCES "races"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_orders" ADD CONSTRAINT "registration_orders_wave_id_fkey" FOREIGN KEY ("wave_id") REFERENCES "start_waves"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_orders" ADD CONSTRAINT "registration_orders_kit_issued_by_staff_id_fkey" FOREIGN KEY ("kit_issued_by_staff_id") REFERENCES "field_staff"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_entries" ADD CONSTRAINT "registration_entries_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registration_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_entries" ADD CONSTRAINT "registration_entries_runner_id_fkey" FOREIGN KEY ("runner_id") REFERENCES "runners"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registration_entries" ADD CONSTRAINT "registration_entries_distance_id_fkey" FOREIGN KEY ("distance_id") REFERENCES "race_distances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bib_change_histories" ADD CONSTRAINT "bib_change_histories_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registration_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_transactions" ADD CONSTRAINT "payment_transactions_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registration_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_payments" ADD CONSTRAINT "online_payments_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_bank_transfers" ADD CONSTRAINT "manual_bank_transfers_transaction_id_fkey" FOREIGN KEY ("transaction_id") REFERENCES "payment_transactions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chip_assignments" ADD CONSTRAINT "chip_assignments_chip_id_fkey" FOREIGN KEY ("chip_id") REFERENCES "rfid_chips"("chip_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chip_assignments" ADD CONSTRAINT "chip_assignments_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registration_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chip_assignments" ADD CONSTRAINT "chip_assignments_assigned_by_staff_id_fkey" FOREIGN KEY ("assigned_by_staff_id") REFERENCES "field_staff"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_chip_reads" ADD CONSTRAINT "raw_chip_reads_chip_id_fkey" FOREIGN KEY ("chip_id") REFERENCES "rfid_chips"("chip_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_chip_reads" ADD CONSTRAINT "raw_chip_reads_checkpoint_id_fkey" FOREIGN KEY ("checkpoint_id") REFERENCES "checkpoints"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoint_scans" ADD CONSTRAINT "checkpoint_scans_chip_id_fkey" FOREIGN KEY ("chip_id") REFERENCES "rfid_chips"("chip_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoint_scans" ADD CONSTRAINT "checkpoint_scans_checkpoint_id_fkey" FOREIGN KEY ("checkpoint_id") REFERENCES "checkpoints"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkpoint_scans" ADD CONSTRAINT "checkpoint_scans_selected_raw_read_id_fkey" FOREIGN KEY ("selected_raw_read_id") REFERENCES "raw_chip_reads"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_versions" ADD CONSTRAINT "leaderboard_versions_distance_id_fkey" FOREIGN KEY ("distance_id") REFERENCES "race_distances"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_athlete_result_id_fkey" FOREIGN KEY ("athlete_result_id") REFERENCES "athlete_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_leaderboard_version_id_fkey" FOREIGN KEY ("leaderboard_version_id") REFERENCES "leaderboard_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leaderboard_entries" ADD CONSTRAINT "leaderboard_entries_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registration_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "e_certificates" ADD CONSTRAINT "e_certificates_athlete_result_id_fkey" FOREIGN KEY ("athlete_result_id") REFERENCES "athlete_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_resolutions" ADD CONSTRAINT "complaint_resolutions_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaint_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_resolutions" ADD CONSTRAINT "complaint_resolutions_athlete_result_id_fkey" FOREIGN KEY ("athlete_result_id") REFERENCES "athlete_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_resolutions" ADD CONSTRAINT "complaint_resolutions_specialist_id_fkey" FOREIGN KEY ("specialist_id") REFERENCES "technical_specialists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_evidences" ADD CONSTRAINT "complaint_evidences_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaint_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ============================================================================
-- 1. CONCURRENCY-SAFE DISJOINT & TITLE CONSISTENCY TRIGGERS (WITH FOR UPDATE)
-- ============================================================================

-- 1.1. Check subtype -> race_staff (Locks parent race_staff row to prevent race condition)
CREATE OR REPLACE FUNCTION check_technical_specialist_subtype()
RETURNS TRIGGER AS $$
DECLARE
    v_title "StaffRoleTitle";
BEGIN
    SELECT "title" INTO v_title FROM "race_staff" WHERE "id" = NEW."id" FOR UPDATE;
    IF v_title IS DISTINCT FROM 'TECHNICAL_SPECIALIST' THEN
        RAISE EXCEPTION 'race_staff.title must be TECHNICAL_SPECIALIST for technical_specialists';
    END IF;
    IF EXISTS (SELECT 1 FROM "field_staff" WHERE "id" = NEW."id") THEN
        RAISE EXCEPTION 'Disjoint constraint violation: staff % already exists in field_staff', NEW."id";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_technical_specialist
BEFORE INSERT OR UPDATE ON "technical_specialists"
FOR EACH ROW EXECUTE FUNCTION check_technical_specialist_subtype();

CREATE OR REPLACE FUNCTION check_field_staff_subtype()
RETURNS TRIGGER AS $$
DECLARE
    v_title "StaffRoleTitle";
BEGIN
    SELECT "title" INTO v_title FROM "race_staff" WHERE "id" = NEW."id" FOR UPDATE;
    IF v_title IS DISTINCT FROM 'FIELD_STAFF' THEN
        RAISE EXCEPTION 'race_staff.title must be FIELD_STAFF for field_staff';
    END IF;
    IF EXISTS (SELECT 1 FROM "technical_specialists" WHERE "id" = NEW."id") THEN
        RAISE EXCEPTION 'Disjoint constraint violation: staff % already exists in technical_specialists', NEW."id";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_field_staff
BEFORE INSERT OR UPDATE ON "field_staff"
FOR EACH ROW EXECUTE FUNCTION check_field_staff_subtype();

-- 1.2. Reverse direction: Prevent changing race_staff.title if subtype row already exists
CREATE OR REPLACE FUNCTION check_race_staff_title_update()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW."title" IS DISTINCT FROM OLD."title" THEN
        IF NEW."title" = 'FIELD_STAFF' AND EXISTS (SELECT 1 FROM "technical_specialists" WHERE "id" = NEW."id") THEN
            RAISE EXCEPTION 'Cannot change race_staff.title to FIELD_STAFF while row exists in technical_specialists';
        END IF;
        IF NEW."title" = 'TECHNICAL_SPECIALIST' AND EXISTS (SELECT 1 FROM "field_staff" WHERE "id" = NEW."id") THEN
            RAISE EXCEPTION 'Cannot change race_staff.title to TECHNICAL_SPECIALIST while row exists in field_staff';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_race_staff_title_update
BEFORE UPDATE OF "title" ON "race_staff"
FOR EACH ROW EXECUTE FUNCTION check_race_staff_title_update();

-- 1.3. Payment Transaction Disjoint Specialization (Locks parent payment_transactions row)
CREATE OR REPLACE FUNCTION check_online_payment_disjoint()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM 1 FROM "payment_transactions" WHERE "id" = NEW."transaction_id" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "manual_bank_transfers" WHERE "transaction_id" = NEW."transaction_id") THEN
        RAISE EXCEPTION 'Disjoint constraint violation: transaction % already exists in manual_bank_transfers', NEW."transaction_id";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_online_payment_disjoint
BEFORE INSERT OR UPDATE ON "online_payments"
FOR EACH ROW EXECUTE FUNCTION check_online_payment_disjoint();

CREATE OR REPLACE FUNCTION check_manual_bank_transfer_disjoint()
RETURNS TRIGGER AS $$
BEGIN
    PERFORM 1 FROM "payment_transactions" WHERE "id" = NEW."transaction_id" FOR UPDATE;
    IF EXISTS (SELECT 1 FROM "online_payments" WHERE "transaction_id" = NEW."transaction_id") THEN
        RAISE EXCEPTION 'Disjoint constraint violation: transaction % already exists in online_payments', NEW."transaction_id";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_manual_bank_transfer_disjoint
BEFORE INSERT OR UPDATE ON "manual_bank_transfers"
FOR EACH ROW EXECUTE FUNCTION check_manual_bank_transfer_disjoint();

-- ============================================================================
-- 2. TWO-WAY CROSS-TABLE DISTANCE & RACE CONSISTENCY TRIGGERS
-- ============================================================================

-- 2.1. When inserting/updating registration_orders (wave_id or race_id)
CREATE OR REPLACE FUNCTION check_order_wave_and_race_consistency()
RETURNS TRIGGER AS $$
DECLARE
    v_wave_distance_id TEXT;
    v_wave_race_id TEXT;
    v_entry_distance_id TEXT;
    v_entry_race_id TEXT;
BEGIN
    SELECT re."distance_id", rd."race_id"
    INTO v_entry_distance_id, v_entry_race_id
    FROM "registration_entries" re
    JOIN "race_distances" rd ON rd."id" = re."distance_id"
    WHERE re."registration_id" = NEW."id";

    IF v_entry_race_id IS NOT NULL AND v_entry_race_id IS DISTINCT FROM NEW."race_id" THEN
        RAISE EXCEPTION 'Race mismatch: RegistrationOrder.race_id (%) does not match RegistrationEntry distance race_id (%)', NEW."race_id", v_entry_race_id;
    END IF;

    IF NEW."wave_id" IS NOT NULL THEN
        SELECT sw."distance_id", rd."race_id"
        INTO v_wave_distance_id, v_wave_race_id
        FROM "start_waves" sw
        JOIN "race_distances" rd ON rd."id" = sw."distance_id"
        WHERE sw."id" = NEW."wave_id";

        IF v_wave_race_id IS DISTINCT FROM NEW."race_id" THEN
            RAISE EXCEPTION 'Race mismatch: StartWave belongs to race %, but RegistrationOrder belongs to race %', v_wave_race_id, NEW."race_id";
        END IF;

        IF v_entry_distance_id IS NOT NULL AND v_wave_distance_id IS DISTINCT FROM v_entry_distance_id THEN
            RAISE EXCEPTION 'Distance mismatch: StartWave distance (%) does not match RegistrationEntry distance (%)', v_wave_distance_id, v_entry_distance_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_order_wave_and_race
BEFORE INSERT OR UPDATE OF "wave_id", "race_id" ON "registration_orders"
FOR EACH ROW EXECUTE FUNCTION check_order_wave_and_race_consistency();

-- 2.2. Reverse direction: When inserting/updating registration_entries
CREATE OR REPLACE FUNCTION check_entry_order_and_wave_consistency()
RETURNS TRIGGER AS $$
DECLARE
    v_order_race_id TEXT;
    v_order_wave_id TEXT;
    v_distance_race_id TEXT;
    v_wave_distance_id TEXT;
BEGIN
    SELECT "race_id", "wave_id" INTO v_order_race_id, v_order_wave_id
    FROM "registration_orders"
    WHERE "id" = NEW."registration_id"
    FOR UPDATE;

    SELECT "race_id" INTO v_distance_race_id
    FROM "race_distances"
    WHERE "id" = NEW."distance_id";

    IF v_order_race_id IS DISTINCT FROM v_distance_race_id THEN
        RAISE EXCEPTION 'Race mismatch: RegistrationEntry distance belongs to race %, but RegistrationOrder belongs to race %', v_distance_race_id, v_order_race_id;
    END IF;

    IF v_order_wave_id IS NOT NULL THEN
        SELECT "distance_id" INTO v_wave_distance_id FROM "start_waves" WHERE "id" = v_order_wave_id;
        IF v_wave_distance_id IS DISTINCT FROM NEW."distance_id" THEN
            RAISE EXCEPTION 'Distance mismatch: RegistrationOrder already assigned to wave of distance %, cannot link to distance %', v_wave_distance_id, NEW."distance_id";
        END IF;
    END IF;

    IF TG_OP = 'UPDATE' AND NEW."distance_id" IS DISTINCT FROM OLD."distance_id" THEN
        IF EXISTS (SELECT 1 FROM "leaderboard_entries" WHERE "registration_id" = NEW."registration_id") THEN
            RAISE EXCEPTION 'Cannot change RegistrationEntry.distance_id after leaderboard entries exist';
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_entry_order_and_wave
BEFORE INSERT OR UPDATE ON "registration_entries"
FOR EACH ROW EXECUTE FUNCTION check_entry_order_and_wave_consistency();

-- 2.3. Prevent changing StartWave.distance_id once used by any RegistrationOrder
CREATE OR REPLACE FUNCTION prevent_wave_distance_change_when_used()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW."distance_id" IS DISTINCT FROM OLD."distance_id" THEN
        IF EXISTS (SELECT 1 FROM "registration_orders" WHERE "wave_id" = NEW."id") THEN
            RAISE EXCEPTION 'Cannot change StartWave.distance_id after registrations have been assigned to this wave';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_wave_distance_change
BEFORE UPDATE OF "distance_id" ON "start_waves"
FOR EACH ROW EXECUTE FUNCTION prevent_wave_distance_change_when_used();

-- 2.4. LeaderboardEntry <-> LeaderboardVersion <-> RegistrationEntry distance consistency
CREATE OR REPLACE FUNCTION check_leaderboard_distance_consistency()
RETURNS TRIGGER AS $$
DECLARE
    v_lb_distance_id TEXT;
    v_reg_distance_id TEXT;
BEGIN
    SELECT "distance_id" INTO v_lb_distance_id FROM "leaderboard_versions" WHERE "id" = NEW."leaderboard_version_id";
    SELECT "distance_id" INTO v_reg_distance_id FROM "registration_entries" WHERE "registration_id" = NEW."registration_id";
    IF v_reg_distance_id IS NULL OR v_lb_distance_id IS DISTINCT FROM v_reg_distance_id THEN
        RAISE EXCEPTION 'Distance mismatch: LeaderboardVersion distance (%) does not match RegistrationEntry distance (%)', v_lb_distance_id, v_reg_distance_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_leaderboard_distance
BEFORE INSERT OR UPDATE ON "leaderboard_entries"
FOR EACH ROW EXECUTE FUNCTION check_leaderboard_distance_consistency();

CREATE OR REPLACE FUNCTION prevent_leaderboard_version_distance_change()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW."distance_id" IS DISTINCT FROM OLD."distance_id" THEN
        IF EXISTS (SELECT 1 FROM "leaderboard_entries" WHERE "leaderboard_version_id" = NEW."id") THEN
            RAISE EXCEPTION 'Cannot change LeaderboardVersion.distance_id once leaderboard_entries exist';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_leaderboard_version_distance_change
BEFORE UPDATE OF "distance_id" ON "leaderboard_versions"
FOR EACH ROW EXECUTE FUNCTION prevent_leaderboard_version_distance_change();

-- ============================================================================
-- 3. TWO-WAY CONFLICT OF INTEREST TRIGGERS (SPECIALIST != RUNNER IN SAME RACE)
-- ============================================================================

-- 3.1. Direction A: When a Runner registers for a distance
CREATE OR REPLACE FUNCTION check_runner_not_specialist_in_same_race()
RETURNS TRIGGER AS $$
DECLARE
    v_race_id TEXT;
BEGIN
    SELECT "race_id" INTO v_race_id FROM "race_distances" WHERE "id" = NEW."distance_id";
    IF EXISTS (
        SELECT 1
        FROM "staff_assignments" sa
        JOIN "technical_specialists" ts ON ts."id" = sa."staff_id"
        WHERE sa."staff_id" = NEW."runner_id"
          AND sa."race_id" = v_race_id
          AND sa."permission_status" <> 'REVOKED'
    ) THEN
        RAISE EXCEPTION 'Conflict of interest (BR-01): TechnicalSpecialist % cannot register as a Runner in the same Race %', NEW."runner_id", v_race_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_runner_not_specialist
BEFORE INSERT OR UPDATE ON "registration_entries"
FOR EACH ROW EXECUTE FUNCTION check_runner_not_specialist_in_same_race();

-- 3.2. Direction B: When a Staff member is assigned to a Race
CREATE OR REPLACE FUNCTION check_specialist_assignment_not_runner_in_same_race()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW."permission_status" <> 'REVOKED' AND EXISTS (SELECT 1 FROM "technical_specialists" WHERE "id" = NEW."staff_id") THEN
        IF EXISTS (
            SELECT 1
            FROM "registration_entries" re
            JOIN "race_distances" rd ON rd."id" = re."distance_id"
            JOIN "registration_orders" ro ON ro."id" = re."registration_id"
            WHERE re."runner_id" = NEW."staff_id"
              AND rd."race_id" = NEW."race_id"
              AND ro."approval_status" <> 'CANCELED'
              AND ro."approval_status" <> 'REJECTED'
        ) THEN
            RAISE EXCEPTION 'Conflict of interest (BR-01): Runner % is already registered in Race % and cannot be assigned as TechnicalSpecialist', NEW."staff_id", NEW."race_id";
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_specialist_assignment_not_runner
BEFORE INSERT OR UPDATE ON "staff_assignments"
FOR EACH ROW EXECUTE FUNCTION check_specialist_assignment_not_runner_in_same_race();

-- ============================================================================
-- 4. AGE GROUP OVERLAP & SINGLE OPEN COMPLAINT TRIGGERS (BR-03, FR-05, FR-26)
-- ============================================================================

-- 4.1. Prevent overlapping AgeGroup ranges within the same distance & gender category
CREATE OR REPLACE FUNCTION check_age_group_no_overlap()
RETURNS TRIGGER AS $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "age_groups" ag
        WHERE ag."distance_id" = NEW."distance_id"
          AND ag."id" <> NEW."id"
          AND (ag."gender_category" IS NULL OR NEW."gender_category" IS NULL OR ag."gender_category" = NEW."gender_category")
          AND int4range(ag."min_age", ag."max_age", '[]') && int4range(NEW."min_age", NEW."max_age", '[]')
    ) THEN
        RAISE EXCEPTION 'Overlapping age group range [%, %] detected for distance %', NEW."min_age", NEW."max_age", NEW."distance_id";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_age_group_no_overlap
BEFORE INSERT OR UPDATE ON "age_groups"
FOR EACH ROW EXECUTE FUNCTION check_age_group_no_overlap();

-- 4.2. Limit to at most 1 active/open complaint per Runner per Distance (FR-26)
CREATE OR REPLACE FUNCTION check_single_open_complaint_per_runner_distance()
RETURNS TRIGGER AS $$
DECLARE
    v_reg_id TEXT;
    v_status "ComplaintStatus";
BEGIN
    SELECT "resolution_status" INTO v_status FROM "complaint_orders" WHERE "id" = NEW."complaint_id";
    IF v_status IN ('OPEN', 'IN_REVIEW', 'NEED_INFO') THEN
        SELECT "registration_id" INTO v_reg_id FROM "leaderboard_entries" WHERE "athlete_result_id" = NEW."athlete_result_id";
        IF EXISTS (
            SELECT 1
            FROM "complaint_resolutions" cr
            JOIN "complaint_orders" co ON co."id" = cr."complaint_id"
            JOIN "leaderboard_entries" le ON le."athlete_result_id" = cr."athlete_result_id"
            WHERE le."registration_id" = v_reg_id
              AND cr."complaint_id" <> NEW."complaint_id"
              AND co."resolution_status" IN ('OPEN', 'IN_REVIEW', 'NEED_INFO')
        ) THEN
            RAISE EXCEPTION 'Runner registration % already has an active open complaint for this distance (FR-26)', v_reg_id;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_single_open_complaint
BEFORE INSERT OR UPDATE ON "complaint_resolutions"
FOR EACH ROW EXECUTE FUNCTION check_single_open_complaint_per_runner_distance();

-- ============================================================================
-- 5. DEFERRABLE CONSTRAINT TRIGGERS FOR TOTAL PARTICIPATION (STEP 7 & STEP 8A)
-- Evaluated at COMMIT time so parent + child/link rows inserted in the same
-- transaction succeed, while orphan parent rows are rejected!
-- ============================================================================

-- 5.1. RaceStaff must belong to TechnicalSpecialist or FieldStaff at COMMIT
CREATE OR REPLACE FUNCTION enforce_race_staff_total_participation()
RETURNS TRIGGER AS $$
DECLARE
    v_staff_id TEXT;
BEGIN
    v_staff_id := COALESCE(NEW."id", OLD."id");
    IF EXISTS (SELECT 1 FROM "race_staff" WHERE "id" = v_staff_id) THEN
        IF NOT EXISTS (SELECT 1 FROM "technical_specialists" WHERE "id" = v_staff_id)
           AND NOT EXISTS (SELECT 1 FROM "field_staff" WHERE "id" = v_staff_id) THEN
            RAISE EXCEPTION 'Total participation violation: race_staff % must have a subtype in technical_specialists or field_staff', v_staff_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_parent
AFTER INSERT OR UPDATE ON "race_staff"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_ts_delete
AFTER DELETE ON "technical_specialists"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_race_staff_on_fs_delete
AFTER DELETE ON "field_staff"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_race_staff_total_participation();

-- 5.2. PaymentTransaction must belong to OnlinePayment or ManualBankTransfer at COMMIT
CREATE OR REPLACE FUNCTION enforce_payment_total_participation()
RETURNS TRIGGER AS $$
DECLARE
    v_tx_id TEXT;
BEGIN
    v_tx_id := COALESCE(NEW."id", OLD."transaction_id");
    IF EXISTS (SELECT 1 FROM "payment_transactions" WHERE "id" = v_tx_id) THEN
        IF NOT EXISTS (SELECT 1 FROM "online_payments" WHERE "transaction_id" = v_tx_id)
           AND NOT EXISTS (SELECT 1 FROM "manual_bank_transfers" WHERE "transaction_id" = v_tx_id) THEN
            RAISE EXCEPTION 'Total participation violation: payment_transactions % must have a subtype in online_payments or manual_bank_transfers', v_tx_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_total_payment_on_parent
AFTER INSERT OR UPDATE ON "payment_transactions"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_payment_on_online_delete
AFTER DELETE ON "online_payments"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_payment_on_manual_delete
AFTER DELETE ON "manual_bank_transfers"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_payment_total_participation();

-- 5.3. RegistrationOrder must have a RegistrationEntry at COMMIT
CREATE OR REPLACE FUNCTION enforce_registration_order_total_participation()
RETURNS TRIGGER AS $$
DECLARE
    v_reg_id TEXT;
BEGIN
    v_reg_id := COALESCE(NEW."id", OLD."registration_id");
    IF EXISTS (SELECT 1 FROM "registration_orders" WHERE "id" = v_reg_id) THEN
        IF NOT EXISTS (SELECT 1 FROM "registration_entries" WHERE "registration_id" = v_reg_id) THEN
            RAISE EXCEPTION 'Total participation violation: registration_orders % must have a corresponding row in registration_entries', v_reg_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_total_reg_order_on_parent
AFTER INSERT OR UPDATE ON "registration_orders"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_registration_order_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_reg_order_on_entry_delete
AFTER DELETE ON "registration_entries"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_registration_order_total_participation();

-- 5.4. AthleteResult must have a LeaderboardEntry at COMMIT
CREATE OR REPLACE FUNCTION enforce_athlete_result_total_participation()
RETURNS TRIGGER AS $$
DECLARE
    v_res_id TEXT;
BEGIN
    v_res_id := COALESCE(NEW."id", OLD."athlete_result_id");
    IF EXISTS (SELECT 1 FROM "athlete_results" WHERE "id" = v_res_id) THEN
        IF NOT EXISTS (SELECT 1 FROM "leaderboard_entries" WHERE "athlete_result_id" = v_res_id) THEN
            RAISE EXCEPTION 'Total participation violation: athlete_results % must have a corresponding row in leaderboard_entries', v_res_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_total_athlete_result_on_parent
AFTER INSERT OR UPDATE ON "athlete_results"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_athlete_result_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_athlete_result_on_entry_delete
AFTER DELETE ON "leaderboard_entries"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_athlete_result_total_participation();

-- 5.5. ComplaintOrder must have a ComplaintResolution at COMMIT
CREATE OR REPLACE FUNCTION enforce_complaint_order_total_participation()
RETURNS TRIGGER AS $$
DECLARE
    v_comp_id TEXT;
BEGIN
    v_comp_id := COALESCE(NEW."id", OLD."complaint_id");
    IF EXISTS (SELECT 1 FROM "complaint_orders" WHERE "id" = v_comp_id) THEN
        IF NOT EXISTS (SELECT 1 FROM "complaint_resolutions" WHERE "complaint_id" = v_comp_id) THEN
            RAISE EXCEPTION 'Total participation violation: complaint_orders % must have a corresponding row in complaint_resolutions', v_comp_id;
        END IF;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_total_complaint_order_on_parent
AFTER INSERT OR UPDATE ON "complaint_orders"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_complaint_order_total_participation();

CREATE CONSTRAINT TRIGGER trg_total_complaint_order_on_res_delete
AFTER DELETE ON "complaint_resolutions"
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_complaint_order_total_participation();
