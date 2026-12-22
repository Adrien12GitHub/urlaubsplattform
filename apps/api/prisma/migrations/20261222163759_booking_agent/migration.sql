-- CreateEnum
CREATE TYPE "SuggestionStatus" AS ENUM ('PROPOSED', 'ACCEPTED');

-- AlterEnum
ALTER TYPE "CaseSource" ADD VALUE 'AGENT_HANDOVER';

-- AlterTable
ALTER TABLE "support_case" ADD COLUMN     "outbox_message_id" UUID;

-- CreateTable
CREATE TABLE "agent_suggestion" (
    "id" UUID NOT NULL,
    "case_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "provider_link_id" TEXT NOT NULL,
    "status" "SuggestionStatus" NOT NULL DEFAULT 'PROPOSED',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "accepted_at" TIMESTAMP(3),

    CONSTRAINT "agent_suggestion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_suggestion_case_id_provider_link_id_key" ON "agent_suggestion"("case_id", "provider_link_id");

-- AddForeignKey
ALTER TABLE "support_case" ADD CONSTRAINT "support_case_outbox_message_id_fkey" FOREIGN KEY ("outbox_message_id") REFERENCES "outbox_message"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_suggestion" ADD CONSTRAINT "agent_suggestion_case_id_fkey" FOREIGN KEY ("case_id") REFERENCES "support_case"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_suggestion" ADD CONSTRAINT "agent_suggestion_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
