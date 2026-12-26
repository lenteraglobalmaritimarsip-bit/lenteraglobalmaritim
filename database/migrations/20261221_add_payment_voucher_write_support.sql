CREATE TABLE app_state_meta (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  revision BIGINT UNSIGNED NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO app_state_meta (id, revision) VALUES (1, 1);

ALTER TABLE payment_vouchers
  ADD COLUMN submission_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NULL
  AFTER request_attachment_data_url;
