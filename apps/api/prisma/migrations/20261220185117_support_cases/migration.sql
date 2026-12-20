-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'RETRYING', 'WAITING_FOR_PARTNER', 'RESOLVED');

-- CreateEnum
CREATE TYPE "CaseSource" AS ENUM ('CUSTOMER_REPORT', 'PAYMENT_DEADLINE', 'BOOKING_FAILED', 'PARTNER_UNREACHABLE');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('REQUESTED', 'GRANTED', 'REJECTED');

-- AlterTable
ALTER TABLE "mock_payment_link" ADD COLUMN     "methods" "PaymentMethod"[] DEFAULT ARRAY['CARD', 'PAYPAL', 'TRANSFER']::"PaymentMethod"[];

-- CreateTable
CREATE TABLE "support_case" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "trip_id" UUID NOT NULL,
    "source" "CaseSource" NOT NULL,
    "problem" TEXT NOT NULL,
    "reported_by_traveler_id" UUID,
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),

    CONSTRAINT "support_case_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "case_note" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "author_account_id" UUID,
    "author_name" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "case_note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval" (
    "id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "requested_by_account_id" UUID NOT NULL,
    "requested_by_name" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'REQUESTED',
    "decided_by_account_id" UUID,
    "decided_by_name" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "approval_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "support_case_number_key" ON "support_case"("number");

-- CreateIndex
CREATE INDEX "support_case_status_created_at_idx" ON "support_case"("status", "created_at");

-- CreateIndex
CREATE INDEX "case_note_case_id_created_at_idx" ON "case_note"("case_id", "created_at");

-- CreateIndex
CREATE INDEX "approval_status_requested_at_idx" ON "approval"("status", "requested_at");

-- AddForeignKey
ALTER TABLE "support_case" ADD CONSTRAINT "support_case_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "support_case" ADD CONSTRAINT "support_case_reported_by_traveler_id_fkey" FOREIGN KEY ("reported_by_traveler_id") REFERENCES "traveler"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "case_note" ADD CONSTRAINT "case_note_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval" ADD CONSTRAINT "approval_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval" ADD CONSTRAINT "approval_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lesbare Fallnummern beginnen bei 7001 (A16), getrennt von den Reisenummern
ALTER SEQUENCE "support_case_number_seq" RESTART WITH 7001;
