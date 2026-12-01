ALTER TABLE payment_batches
  ADD COLUMN bank_charge_exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0
  CHECK (bank_charge_exchange_rate_usd_to_idr >= 0)
  AFTER bank_charge;
