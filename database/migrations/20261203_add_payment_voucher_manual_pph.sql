ALTER TABLE payment_voucher_items
  ADD COLUMN pph_manual TINYINT(1) NOT NULL DEFAULT 0 AFTER pph_rate;
