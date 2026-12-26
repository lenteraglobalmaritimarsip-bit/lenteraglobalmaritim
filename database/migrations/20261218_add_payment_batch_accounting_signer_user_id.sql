ALTER TABLE payment_batches
  ADD COLUMN accounting_signer_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin
  NULL AFTER accounting_signer_name;
