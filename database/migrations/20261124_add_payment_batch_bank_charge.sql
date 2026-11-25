ALTER TABLE payment_batches
  ADD COLUMN bank_charge DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (bank_charge >= 0)
    AFTER total_amount;
