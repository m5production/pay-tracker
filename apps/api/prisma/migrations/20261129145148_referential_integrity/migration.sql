-- CreateIndex
CREATE UNIQUE INDEX "receipt_uploads_object_key_key" ON "receipt_uploads"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_object_key_key" ON "receipts"("object_key");

-- AddForeignKey
ALTER TABLE "collection_members" ADD CONSTRAINT "collection_members_removed_by_user_id_fkey" FOREIGN KEY ("removed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_status_changed_by_user_id_fkey" FOREIGN KEY ("status_changed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Additional domain integrity checks not expressible in Prisma schema.
ALTER TABLE "users" ADD CONSTRAINT "users_email_not_blank_chk" CHECK (length(btrim("email")) > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_title_not_blank_chk" CHECK (length(btrim("title")) > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_goal_not_blank_chk" CHECK (length(btrim("goal")) > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_fixed_amount_shape_chk" CHECK (
  ("type" = 'regular' AND "amount_type" = 'fixed' AND "fixed_amount_minor" IS NOT NULL)
  OR (("type" <> 'regular' OR "amount_type" <> 'fixed') AND "fixed_amount_minor" IS NULL)
);
ALTER TABLE "stages" ADD CONSTRAINT "stages_sequence_positive_chk" CHECK ("sequence" > 0);
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_expires_after_created_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_expires_after_created_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_expires_after_created_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "receipt_uploads" ADD CONSTRAINT "receipt_uploads_expires_after_created_chk" CHECK ("expires_at" > "created_at");
ALTER TABLE "receipt_uploads" ADD CONSTRAINT "receipt_uploads_file_name_not_blank_chk" CHECK (length(btrim("file_name")) > 0);
ALTER TABLE "receipt_uploads" ADD CONSTRAINT "receipt_uploads_object_key_not_blank_chk" CHECK (length(btrim("object_key")) > 0);
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_file_name_not_blank_chk" CHECK (length(btrim("file_name")) > 0);
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_object_key_not_blank_chk" CHECK (length(btrim("object_key")) > 0);
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_idempotency_key_not_blank_chk" CHECK (length(btrim("idempotency_key")) > 0);
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_event_type_not_blank_chk" CHECK (length(btrim("event_type")) > 0);
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_event_type_not_blank_chk" CHECK (length(btrim("event_type")) > 0);
