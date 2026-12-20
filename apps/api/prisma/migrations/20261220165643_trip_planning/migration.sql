-- CreateEnum
CREATE TYPE "TripStatus" AS ENUM ('PLANNING', 'PLAN_FIXED', 'BOOKED', 'ALL_ABOARD');

-- CreateEnum
CREATE TYPE "ParticipationRole" AS ENUM ('ORGANIZER', 'TRAVELER');

-- CreateTable
CREATE TABLE "trip" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "destination" TEXT NOT NULL,
    "departure_date" DATE,
    "return_date" DATE,
    "budget_per_person_cents" INTEGER NOT NULL,
    "vote_ends_at" TIMESTAMP(3) NOT NULL,
    "activities" TEXT[],
    "status" "TripStatus" NOT NULL DEFAULT 'PLANNING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trip_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "participation" (
    "id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "traveler_id" UUID NOT NULL,
    "role" "ParticipationRole" NOT NULL,
    "meeting_point_read" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "participation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "date_proposal" (
    "id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "date_proposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vote" (
    "proposal_id" UUID NOT NULL,
    "traveler_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vote_pkey" PRIMARY KEY ("proposal_id","traveler_id")
);

-- CreateTable
CREATE TABLE "audit_log_entry" (
    "id" UUID NOT NULL,
    "trip_id" UUID,
    "actor_account_id" UUID,
    "actor_name" TEXT NOT NULL,
    "actor_role" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" TEXT NOT NULL,
    "details" JSONB,
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trip_number_key" ON "trip"("number");

-- CreateIndex
CREATE UNIQUE INDEX "participation_trip_id_traveler_id_key" ON "participation"("trip_id", "traveler_id");

-- CreateIndex
CREATE UNIQUE INDEX "date_proposal_trip_id_start_date_end_date_key" ON "date_proposal"("trip_id", "start_date", "end_date");

-- CreateIndex
CREATE UNIQUE INDEX "audit_log_entry_idempotency_key_key" ON "audit_log_entry"("idempotency_key");

-- CreateIndex
CREATE INDEX "audit_log_entry_trip_id_created_at_idx" ON "audit_log_entry"("trip_id", "created_at");

-- AddForeignKey
ALTER TABLE "participation" ADD CONSTRAINT "participation_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "participation" ADD CONSTRAINT "participation_traveler_id_fkey" FOREIGN KEY ("traveler_id") REFERENCES "traveler"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_proposal" ADD CONSTRAINT "date_proposal_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "date_proposal" ADD CONSTRAINT "date_proposal_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "traveler"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vote" ADD CONSTRAINT "vote_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "date_proposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vote" ADD CONSTRAINT "vote_traveler_id_fkey" FOREIGN KEY ("traveler_id") REFERENCES "traveler"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_log_entry" ADD CONSTRAINT "audit_log_entry_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lesbare Reisenummern beginnen bei 2041 (A16)
ALTER SEQUENCE "trip_number_seq" RESTART WITH 2041;
