-- CreateTable
CREATE TABLE "process_step_log" (
    "id" UUID NOT NULL,
    "instance_id" UUID NOT NULL,
    "element_id" TEXT NOT NULL,
    "entered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),

    CONSTRAINT "process_step_log_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_attempt" (
    "id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "succeeded" BOOLEAN NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "process_step_log_instance_id_element_id_idx" ON "process_step_log"("instance_id", "element_id");

-- CreateIndex
CREATE INDEX "process_step_log_left_at_idx" ON "process_step_log"("left_at");

-- CreateIndex
CREATE INDEX "payment_attempt_created_at_idx" ON "payment_attempt"("created_at");

-- AddForeignKey
ALTER TABLE "process_step_log" ADD CONSTRAINT "process_step_log_instance_id_fkey" FOREIGN KEY ("instance_id") REFERENCES "process_instance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_attempt" ADD CONSTRAINT "payment_attempt_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Laufende Reisen übernehmen: Ihr aktueller Schritt gilt ab der letzten Prozessänderung als betreten.
INSERT INTO "process_step_log" ("id", "instance_id", "element_id", "entered_at")
SELECT gen_random_uuid(), i."id", s."element_id", i."updated_at"
FROM "process_instance" i
CROSS JOIN LATERAL unnest(i."active_steps") AS s("element_id")
WHERE NOT i."completed" AND (s."element_id" LIKE 'Task\_%' OR s."element_id" = 'Sub_ZahlungAbwickeln');
