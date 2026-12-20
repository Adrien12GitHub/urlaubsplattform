-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('OPEN', 'PAID', 'DECLINED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CARD', 'PAYPAL', 'TRANSFER');

-- CreateEnum
CREATE TYPE "MockPaymentLinkStatus" AS ENUM ('OPEN', 'COMPLETED');

-- AlterTable
ALTER TABLE "traveler" ADD COLUMN     "test_declines_cards" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "payment" (
    "id" UUID NOT NULL,
    "trip_id" UUID NOT NULL,
    "traveler_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'OPEN',
    "method" "PaymentMethod",
    "provider_link_id" TEXT,
    "link_url" TEXT,
    "link_sent_at" TIMESTAMP(3),
    "paid_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mock_payment_link" (
    "id" TEXT NOT NULL,
    "reference" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "language" "Language" NOT NULL,
    "decline_card" BOOLEAN NOT NULL,
    "return_url" TEXT NOT NULL,
    "status" "MockPaymentLinkStatus" NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mock_payment_link_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_provider_link_id_key" ON "payment"("provider_link_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_trip_id_traveler_id_key" ON "payment"("trip_id", "traveler_id");

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_trip_id_fkey" FOREIGN KEY ("trip_id") REFERENCES "trip"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_traveler_id_fkey" FOREIGN KEY ("traveler_id") REFERENCES "traveler"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
