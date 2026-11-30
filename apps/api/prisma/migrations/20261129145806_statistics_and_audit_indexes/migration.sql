-- CreateIndex
CREATE INDEX "audit_events_object_type_object_id_occurred_at_idx" ON "audit_events"("object_type", "object_id", "occurred_at");

-- CreateIndex
CREATE INDEX "contributions_user_id_status_payment_date_idx" ON "contributions"("user_id", "status", "payment_date");

