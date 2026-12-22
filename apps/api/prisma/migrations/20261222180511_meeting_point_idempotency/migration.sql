-- AlterTable
ALTER TABLE "trip" ADD COLUMN     "meeting_message" TEXT,
ADD COLUMN     "meeting_place" TEXT,
ADD COLUMN     "meeting_point_revision" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "meeting_point_sent_at" TIMESTAMP(3),
ADD COLUMN     "meeting_reminder_minutes" INTEGER,
ADD COLUMN     "meeting_time" TEXT;

-- CreateTable
CREATE TABLE "idempotency_record" (
    "account_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "status_code" INTEGER,
    "body" TEXT,
    "locked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "idempotency_record_pkey" PRIMARY KEY ("account_id","key")
);

-- CreateIndex
CREATE INDEX "idempotency_record_locked_at_idx" ON "idempotency_record"("locked_at");
