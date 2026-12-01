ALTER TABLE payment_vouchers
  ADD COLUMN request_attachment_name VARCHAR(255) NOT NULL DEFAULT '' AFTER payment_proof_data_url,
  ADD COLUMN request_attachment_data_url LONGTEXT NULL AFTER request_attachment_name;
