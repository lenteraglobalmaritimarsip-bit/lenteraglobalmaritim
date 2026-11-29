ALTER TABLE payment_voucher_items
  ADD COLUMN vat_rate DECIMAL(6,5) NOT NULL DEFAULT 0;

UPDATE payment_voucher_items
SET vat_rate = 0.11
WHERE vat_applied = 1;
