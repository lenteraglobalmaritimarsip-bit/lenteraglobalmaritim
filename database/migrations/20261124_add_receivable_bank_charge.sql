ALTER TABLE accounts_receivable_entries
  ADD COLUMN bank_charge DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (bank_charge >= 0)
    AFTER usd_amount,
  ADD COLUMN bank_charge_currency ENUM('IDR', 'USD') NOT NULL DEFAULT 'IDR'
    AFTER bank_charge;
