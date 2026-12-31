-- A Full sale takes a security deposit for the cylinder, refunded when it comes
-- back. The money ledger gets its own entry types, so a deposit is never read
-- as a sale, and both ledgers can name the refund a row belongs to.
--
-- Its own migration: Postgres refuses to use a new enum value in the same
-- transaction that adds it.
ALTER TYPE "LedgerEntryType" ADD VALUE IF NOT EXISTS 'DEPOSIT';
ALTER TYPE "LedgerEntryType" ADD VALUE IF NOT EXISTS 'DEPOSIT_REFUND';
ALTER TYPE "LedgerEntryType" ADD VALUE IF NOT EXISTS 'REFUND_PAID';

ALTER TYPE "ref_type" ADD VALUE IF NOT EXISTS 'DEPOSIT_REFUND';
