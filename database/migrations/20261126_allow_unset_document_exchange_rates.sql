-- Back up the database before applying. Zero means no rate has been entered.

ALTER TABLE vessel_calls
  MODIFY COLUMN exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0
    CHECK (exchange_rate_usd_to_idr >= 0);

ALTER TABLE quotations
  MODIFY COLUMN exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0
    CHECK (exchange_rate_usd_to_idr >= 0);

ALTER TABLE fda_records
  MODIFY COLUMN exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0
    CHECK (exchange_rate_usd_to_idr >= 0);
