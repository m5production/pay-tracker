/*
  Warnings:

  - Made the column `idempotency_key` on table `contributions` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "contributions" ALTER COLUMN "idempotency_key" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "receipt_uploads" ADD CONSTRAINT "receipt_uploads_contribution_id_fkey" FOREIGN KEY ("contribution_id") REFERENCES "contributions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Domain integrity checks
ALTER TABLE "users" ADD CONSTRAINT "users_display_name_not_blank_chk" CHECK (length(btrim("display_name")) > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_dates_chk" CHECK ("end_date" >= "start_date");
ALTER TABLE "collections" ADD CONSTRAINT "collections_fixed_amount_positive_chk" CHECK ("fixed_amount_minor" IS NULL OR "fixed_amount_minor" > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_payment_methods_not_empty_chk" CHECK (array_length("payment_methods", 1) IS NOT NULL AND array_length("payment_methods", 1) > 0);
ALTER TABLE "collections" ADD CONSTRAINT "collections_visibility_amounts_chk" CHECK ("visibility_members" OR NOT "visibility_amounts");
ALTER TABLE "stages" ADD CONSTRAINT "stages_dates_chk" CHECK ("end_date" >= "start_date");
ALTER TABLE "stages" ADD CONSTRAINT "stages_fixed_amount_positive_chk" CHECK ("fixed_amount_minor" IS NULL OR "fixed_amount_minor" > 0);
ALTER TABLE "contributions" ADD CONSTRAINT "contributions_amount_positive_chk" CHECK ("amount_minor" > 0);
ALTER TABLE "receipt_uploads" ADD CONSTRAINT "receipt_uploads_size_chk" CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760);
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_size_chk" CHECK ("size_bytes" > 0 AND "size_bytes" <= 10485760);
ALTER TABLE "notes" ADD CONSTRAINT "notes_body_not_blank_chk" CHECK (length(btrim("body")) > 0);

-- Case-insensitive user email uniqueness.
CREATE UNIQUE INDEX "users_email_lower_key" ON "users" (lower("email"));

-- At most one active unused invitation representation per email at the database level.
-- Application code moves superseded invitations to revoked before creating a replacement.
CREATE UNIQUE INDEX "invitations_one_active_per_email_key" ON "invitations" (lower("email")) WHERE "status" = 'active';

-- At most one active membership for a user in a collection.
CREATE UNIQUE INDEX "collection_members_one_active_per_user_key" ON "collection_members" ("collection_id", "user_id") WHERE "status" = 'active';

-- A temporary receipt upload can be bound to at most one contribution.
CREATE UNIQUE INDEX "receipt_uploads_contribution_once_key" ON "receipt_uploads" ("contribution_id") WHERE "contribution_id" IS NOT NULL;

-- At most one active contribution per member in a regular collection.
CREATE UNIQUE INDEX "contributions_one_active_regular_key" ON "contributions" ("member_id") WHERE "stage_id" IS NULL AND "status" IN ('pending', 'confirmed');

-- At most one active contribution per member and stage in a staged collection.
CREATE UNIQUE INDEX "contributions_one_active_stage_key" ON "contributions" ("member_id", "stage_id") WHERE "stage_id" IS NOT NULL AND "status" IN ('pending', 'confirmed');

-- Make audit events immutable at the database level.
CREATE OR REPLACE FUNCTION prevent_audit_event_modification()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_events are immutable';
END;
$$;

CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON "audit_events"
FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_modification();

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON "audit_events"
FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_modification();
