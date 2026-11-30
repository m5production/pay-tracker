-- DropIndex
DROP INDEX "stages_collection_id_sequence_key";

-- CreateTable
CREATE TABLE "login_attempts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "email" TEXT NOT NULL,
    "user_id" UUID,
    "succeeded" BOOLEAN NOT NULL,
    "attempted_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip_address" TEXT,
    "user_agent" TEXT,

    CONSTRAINT "login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "login_attempts_email_attempted_at_idx" ON "login_attempts"("email", "attempted_at");

-- CreateIndex
CREATE INDEX "login_attempts_user_id_attempted_at_idx" ON "login_attempts"("user_id", "attempted_at");

-- AddForeignKey
ALTER TABLE "login_attempts" ADD CONSTRAINT "login_attempts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Only one non-deleted stage may occupy a sequence position in a collection.
CREATE UNIQUE INDEX "stages_one_active_sequence_per_collection_key" ON "stages" ("collection_id", "sequence") WHERE "deleted_at" IS NULL;

ALTER TABLE "login_attempts" ADD CONSTRAINT "login_attempts_email_not_blank_chk" CHECK (length(btrim("email")) > 0);
