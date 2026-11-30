-- Prisma scalar-list nullability is not fully represented in generated PostgreSQL DDL.
-- The API contract requires at least one payment method for every collection.
ALTER TABLE "collections" ALTER COLUMN "payment_methods" SET NOT NULL;

ALTER TABLE "collections" DROP CONSTRAINT "collections_payment_methods_not_empty_chk";
ALTER TABLE "collections" ADD CONSTRAINT "collections_payment_methods_not_empty_chk" CHECK (cardinality("payment_methods") > 0);
