-- CreateEnum
CREATE TYPE "Language" AS ENUM ('de', 'en');

-- CreateEnum
CREATE TYPE "GlobalRole" AS ENUM ('BOOKING_STAFF', 'BOOKING_LEAD', 'PLATFORM_AGENT');

-- CreateTable
CREATE TABLE "traveler" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "language" "Language" NOT NULL DEFAULT 'de',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "traveler_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_account" (
    "id" UUID NOT NULL,
    "login" TEXT NOT NULL,
    "display_name" TEXT NOT NULL,
    "global_role" "GlobalRole",
    "can_login" BOOLEAN NOT NULL DEFAULT true,
    "traveler_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process_instance" (
    "id" UUID NOT NULL,
    "business_key" TEXT NOT NULL,
    "engine_state" JSONB NOT NULL,
    "active_steps" TEXT[],
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "process_instance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "traveler_email_key" ON "traveler"("email");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_login_key" ON "user_account"("login");

-- CreateIndex
CREATE UNIQUE INDEX "user_account_traveler_id_key" ON "user_account"("traveler_id");

-- CreateIndex
CREATE UNIQUE INDEX "process_instance_business_key_key" ON "process_instance"("business_key");

-- AddForeignKey
ALTER TABLE "user_account" ADD CONSTRAINT "user_account_traveler_id_fkey" FOREIGN KEY ("traveler_id") REFERENCES "traveler"("id") ON DELETE SET NULL ON UPDATE CASCADE;
