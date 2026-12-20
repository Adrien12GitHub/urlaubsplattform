-- AlterTable
ALTER TABLE "process_instance" ADD COLUMN     "timer_due_at" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "process_instance_timer_due_at_idx" ON "process_instance"("timer_due_at");
