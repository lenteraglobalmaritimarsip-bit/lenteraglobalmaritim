-- MaritimPort / Lentera Global Maritim
-- MariaDB 10.4+ / MySQL 8.0.16+ schema for operational, Finance, Accounting, Director, and HR workflows.
-- Runtime: PHP API (api/*.php) + MariaDB. Application data is NOT stored in browser storage.
-- IDs are supplied by the application (for example USR-001 and EXP-001).
-- Fresh install: import this file once. Existing databases must be upgraded separately.

SET NAMES utf8mb4;

CREATE TABLE branches (
  id SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(10) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO branches (id, code, name) VALUES
  (1, 'JKT', 'Jakarta'),
  (2, 'BJM', 'Banjarmasin'),
  (3, 'SBY', 'Surabaya'),
  (4, 'MKS', 'Makassar'),
  (5, 'SRG', 'Semarang'),
  (6, 'BTM', 'Batam');

CREATE TABLE users (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL,
  username VARCHAR(100) UNIQUE,
  password_hash TEXT,
  role ENUM('ADMIN', 'SALES', 'MANAGER_OPS', 'FDA', 'FINANCE', 'ACCOUNTING', 'DIRECTOR', 'HR_ADMINISTRASI', 'PEKERJA', 'HR_ADMINISTRASI_LGF', 'PEKERJA_LGF') NOT NULL,
  department VARCHAR(120) NOT NULL,
  branch_name VARCHAR(150),
  branch_id SMALLINT UNSIGNED,
  position VARCHAR(120),
  phone VARCHAR(50),
  status ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  failed_login_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
  locked_at DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_users_role_status (role, status),
  INDEX idx_users_branch (branch_id),
  CONSTRAINT fk_users_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE auth_biometric_credentials (
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  public_key_der VARCHAR(1400) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, device_id),
  CONSTRAINT fk_biometric_credential_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE auth_biometric_challenges (
  id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  device_id CHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  purpose ENUM('ENROLL', 'LOGIN') NOT NULL,
  challenge_value CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed_at DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_biometric_challenge_rate (user_id, device_id, created_at),
  CONSTRAINT fk_biometric_challenge_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE user_app_data (
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  data_key VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  data_json JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (user_id, data_key),
  CONSTRAINT fk_user_app_data_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pda_number_sequences (
  year SMALLINT UNSIGNED NOT NULL,
  branch_code VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  last_sequence INT UNSIGNED NOT NULL,
  PRIMARY KEY (year, branch_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fpda_number_sequences (
  year SMALLINT UNSIGNED NOT NULL,
  branch_code VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  last_sequence INT UNSIGNED NOT NULL,
  PRIMARY KEY (year, branch_code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE customers (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  code VARCHAR(50) NOT NULL UNIQUE,
  company_name VARCHAR(200) NOT NULL,
  country VARCHAR(100) NOT NULL,
  customer_type ENUM('PRINCIPAL', 'CHARTERER', 'SHIPOWNER') NOT NULL,
  contact_person VARCHAR(150) NOT NULL,
  email VARCHAR(255) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  address TEXT NOT NULL,
  credit_term_days INT NOT NULL DEFAULT 30 CHECK (credit_term_days >= 0),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE vessels (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  name VARCHAR(200) NOT NULL,
  imo_number VARCHAR(30) NOT NULL UNIQUE,
  flag VARCHAR(100) NOT NULL,
  vessel_type ENUM('BULK CARRIER', 'CONTAINER', 'OIL TANKER', 'GENERAL CARGO', 'TUG & BARGE', 'LNG CARRIER') NOT NULL,
  grt DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (grt >= 0),
  nrt DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (nrt >= 0),
  dwt DECIMAL(18,2) NOT NULL DEFAULT 0 CHECK (dwt >= 0),
  loa DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (loa >= 0),
  beam DECIMAL(12,2) NOT NULL DEFAULT 0 CHECK (beam >= 0),
  year_built INT CHECK (year_built BETWEEN 1800 AND 2200),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ports (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  code VARCHAR(30) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL UNIQUE,
  country VARCHAR(100) NOT NULL,
  channel_depth_meters INT NOT NULL DEFAULT 0 CHECK (channel_depth_meters >= 0),
  tide_restriction TEXT,
  operating_hours VARCHAR(100),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE zones (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  port_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  zone_code VARCHAR(40) NOT NULL,
  zone_name VARCHAR(150) NOT NULL,
  zone_type ENUM('BERTH', 'ANCHORAGE', 'STS', 'INNER_ROAD', 'OUTER_ROAD') NOT NULL,
  max_draft_meters DECIMAL(10,3) NOT NULL DEFAULT 0 CHECK (max_draft_meters >= 0),
  description TEXT,
  UNIQUE KEY uq_zones_port_code (port_id, zone_code),
  CONSTRAINT fk_zones_port FOREIGN KEY (port_id) REFERENCES ports(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fix_tariffs (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  port_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  port_name VARCHAR(150) NOT NULL,
  service_name VARCHAR(200) NOT NULL,
  cost_category VARCHAR(80),
  grt_min INT,
  grt_max INT,
  dwt INT,
  calculation_basis ENUM('PER_GRT', 'PER_DAY', 'LUMP_SUM', 'PER_HOUR', 'PER_MOVE') NOT NULL,
  tariff_type ENUM('FIXED', 'VARIABLE', 'QTY_CARGO'),
  rate_idr DECIMAL(30,4),
  rate_usd DECIMAL(30,4),
  remarks TEXT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  CHECK (grt_min IS NULL OR grt_min >= 0),
  CHECK (grt_max IS NULL OR grt_max >= 0),
  INDEX idx_fix_tariffs_port_service (port_id, service_name),
  INDEX idx_fix_tariffs_port_grt (port_id, grt_min, grt_max),
  CONSTRAINT fk_fix_tariffs_port FOREIGN KEY (port_id) REFERENCES ports(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE expenses_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  port_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  port_name VARCHAR(150),
  code VARCHAR(50) NOT NULL UNIQUE,
  category VARCHAR(80) NOT NULL,
  name VARCHAR(200) NOT NULL,
  rate_idr DECIMAL(30,4),
  rate_usd DECIMAL(30,4),
  calculation_type ENUM('FIXED', 'VARIABLE', 'QTY_CARGO'),
  remarks TEXT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_expenses_items_port_category (port_id, category),
  CONSTRAINT fk_expenses_items_port FOREIGN KEY (port_id) REFERENCES ports(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE vendor_partners (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  vendor_name VARCHAR(200) NOT NULL,
  pic_name VARCHAR(200),
  address TEXT,
  phone VARCHAR(50),
  bank_name VARCHAR(150),
  paid_name VARCHAR(200),
  account_number VARCHAR(80),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_vendor_partners_name (vendor_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE chart_of_accounts (
  id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  code VARCHAR(20) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  account_desc VARCHAR(250) NOT NULL,
  account_group VARCHAR(80) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_chart_of_accounts_code_desc (code, account_desc),
  INDEX idx_chart_of_accounts_group (account_group, code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bank_accounts (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  bank_name VARCHAR(200) NOT NULL,
  branch VARCHAR(150),
  branch_name VARCHAR(150) NOT NULL,
  branch_id SMALLINT UNSIGNED,
  account_name VARCHAR(200) NOT NULL,
  account_number VARCHAR(80) NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL DEFAULT 'IDR',
  coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_bank_accounts_name (bank_name, account_name),
  INDEX idx_bank_accounts_branch (branch_name),
  INDEX idx_bank_accounts_branch_id (branch_id),
  CONSTRAINT fk_bank_accounts_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
  CONSTRAINT fk_bank_accounts_coa FOREIGN KEY (coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE bank_account_opening_balances (
  bank_account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL,
  opening_amount DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (opening_amount >= 0),
  effective_date DATE NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (bank_account_id, currency),
  INDEX idx_bank_account_opening_balances_date (effective_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE cash_balance_adjustments (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  bank_account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_name VARCHAR(150) NOT NULL,
  branch_id SMALLINT UNSIGNED,
  bank_name VARCHAR(200) NOT NULL,
  account_number VARCHAR(80) NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL,
  amount DECIMAL(30,2) NOT NULL,
  effective_date DATE NOT NULL,
  reason TEXT NOT NULL,
  created_by VARCHAR(200) NOT NULL,
  created_at DATETIME(3) NOT NULL,
  INDEX idx_cash_balance_adjustments_account_date (bank_account_id, effective_date),
  INDEX idx_cash_balance_adjustments_branch_date (branch_name, effective_date),
  INDEX idx_cash_balance_adjustments_branch_id_date (branch_id, effective_date),
  CONSTRAINT fk_cash_balance_adjustments_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_vouchers (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  voucher_number VARCHAR(50) UNIQUE,
  journal_number VARCHAR(40) UNIQUE,
  request_number VARCHAR(50) NOT NULL UNIQUE,
  branch_name VARCHAR(150) NOT NULL,
  branch_id SMALLINT UNSIGNED,
  request_date DATE NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL DEFAULT 'IDR',
  exchange_rate_usd_to_idr DECIMAL(30,12) NULL,
  exchange_rate_date DATE NULL,
  requested_payment_date DATE NOT NULL,
  job_info ENUM('OPERASIONAL', 'JOB_VESSEL') NOT NULL,
  request_by VARCHAR(200) NOT NULL,
  request_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
  vendor_partner_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  vendor_name VARCHAR(200) NOT NULL,
  paid_to VARCHAR(200),
  bank_name VARCHAR(150),
  account_number VARCHAR(80),
  total_paid_amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  status ENUM('PENDING_MANAGER', 'APPROVED', 'REJECTED', 'PAID') NOT NULL DEFAULT 'PENDING_MANAGER',
  approval_target_role VARCHAR(30),
  approval_target_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  approval_target_name VARCHAR(200),
  manager_note TEXT,
  reviewed_by VARCHAR(200),
  reviewed_at DATETIME(3) NULL,
  paid_by VARCHAR(200),
  paid_at DATETIME(3) NULL,
  paid_from_bank_account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NULL,
  payment_surcharge DECIMAL(30,2) NOT NULL DEFAULT 0,
  payment_other_expenses DECIMAL(30,2) NOT NULL DEFAULT 0,
  payment_description TEXT,
  payment_surcharge_coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  payment_other_expenses_coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  payment_total_amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  payment_proof_data_url LONGTEXT,
  request_attachment_name VARCHAR(255) NOT NULL DEFAULT '',
  request_attachment_data_url LONGTEXT,
  payment_history JSON NULL,
  payment_journal_lines JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_payment_vouchers_date (request_date),
  INDEX idx_payment_vouchers_requester (request_by_user_id),
  INDEX idx_payment_vouchers_branch_date (branch_name, request_date),
  INDEX idx_payment_vouchers_branch_id_date (branch_id, request_date),
  INDEX idx_payment_vouchers_approval_target (approval_target_user_id, status),
  INDEX idx_payment_vouchers_source_bank (paid_from_bank_account_id),
  CONSTRAINT fk_payment_vouchers_vendor FOREIGN KEY (vendor_partner_id) REFERENCES vendor_partners(id) ON DELETE SET NULL,
  CONSTRAINT fk_payment_vouchers_source_bank FOREIGN KEY (paid_from_bank_account_id) REFERENCES bank_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_payment_vouchers_surcharge_coa FOREIGN KEY (payment_surcharge_coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_payment_vouchers_other_expenses_coa FOREIGN KEY (payment_other_expenses_coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_payment_vouchers_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_voucher_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  voucher_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no INT NOT NULL,
  job_number VARCHAR(100) NOT NULL,
  document_type ENUM('FDA', 'FPDA') NULL,
  document_number VARCHAR(180) NULL,
  customer_name VARCHAR(200) NOT NULL,
  item_service VARCHAR(250) NOT NULL,
  category VARCHAR(100) NOT NULL DEFAULT '',
  tariff_type VARCHAR(20) NOT NULL DEFAULT 'FIXED',
  price DECIMAL(30,2) NOT NULL DEFAULT 0,
  quantity DECIMAL(12,3) NOT NULL DEFAULT 1,
  unit VARCHAR(60) NULL,
  remarks TEXT NULL,
  coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  vat_applied TINYINT(1) NOT NULL DEFAULT 0,
  vat_rate DECIMAL(6,5) NOT NULL DEFAULT 0,
  vat_amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  total DECIMAL(30,2) NOT NULL DEFAULT 0,
  pph23_applied TINYINT(1) NOT NULL DEFAULT 0,
  pph_rate DECIMAL(5,4) NOT NULL DEFAULT 0,
  pph23_amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  paid_amount DECIMAL(30,2) NOT NULL DEFAULT 0,
  INDEX idx_payment_voucher_items_voucher (voucher_id, line_no),
  INDEX idx_payment_voucher_items_job (job_number),
  INDEX idx_payment_voucher_items_coa (coa_id),
  CONSTRAINT fk_payment_voucher_items_coa FOREIGN KEY (coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_payment_voucher_items_voucher FOREIGN KEY (voucher_id) REFERENCES payment_vouchers(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payment_batches (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  batch_number VARCHAR(50) NOT NULL UNIQUE,
  branch_name VARCHAR(150) NOT NULL,
  branch_id SMALLINT UNSIGNED,
  created_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  currency ENUM('IDR', 'USD') NOT NULL,
  vendor_partner_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  vendor_name VARCHAR(200) NOT NULL,
  paid_to VARCHAR(200) NOT NULL,
  bank_name VARCHAR(150) NOT NULL,
  account_number VARCHAR(80) NOT NULL,
  paid_from_bank_account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_bank_name VARCHAR(200) NOT NULL,
  source_account_name VARCHAR(200) NOT NULL,
  source_account_number VARCHAR(80) NOT NULL,
  payment_date DATE NOT NULL,
  paid_at DATETIME(3) NOT NULL,
  paid_by VARCHAR(200) NOT NULL,
  accounting_signer_name VARCHAR(200) NOT NULL,
  bank_transfer_reference VARCHAR(150) NOT NULL DEFAULT '',
  payment_proof_name VARCHAR(255) NOT NULL DEFAULT '',
  payment_proof_data_url LONGTEXT,
  total_amount DECIMAL(30,2) NOT NULL,
  bank_charge DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (bank_charge >= 0),
  bank_charge_exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (bank_charge_exchange_rate_usd_to_idr >= 0),
  allocations JSON NOT NULL,
  correction_requests JSON NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_payment_batches_branch_date (branch_id, payment_date),
  INDEX idx_payment_batches_bank_date (paid_from_bank_account_id, payment_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE vessel_calls (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  vessel_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  port_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  customer_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL,
  exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (exchange_rate_usd_to_idr >= 0),
  eta DATETIME(3),
  etd DATETIME(3),
  purpose_of_call ENUM('CARGO_DISCHARGE', 'CARGO_LOADING', 'CARGO_OPERATIONS', 'SHIP_SERVICES_SUPPLIES', 'CREW_PASSENGER_OPERATIONS', 'TECHNICAL_EMERGENCY', 'PORT_SERVICE', 'HUSBANDRY_SERVICES', 'VESSEL_SUPPLIES', 'MAINTENANCE_WASTE_MANAGEMENT', 'ADMINISTRATIVE_SERVICES', 'BUNKERING', 'CREW_CHANGE_ONLY', 'REPAIR_MAINTENANCE') NOT NULL,
  current_stage ENUM('INQUIRY', 'QUOTATION', 'MANAGER_APPROVAL', 'OPERATIONAL', 'FDA', 'AP_AR', 'PRINCIPAL_INVOICE', 'CLOSED') NOT NULL DEFAULT 'INQUIRY',
  status ENUM('INQUIRY', 'QUOTED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED') NOT NULL DEFAULT 'INQUIRY',
  voided_at DATETIME(3),
  voided_by_name VARCHAR(150),
  void_reason TEXT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_vessel_calls_stage_status (current_stage, status),
  INDEX idx_vessel_calls_port (port_id),
  INDEX idx_vessel_calls_customer (customer_id),
  CONSTRAINT fk_vessel_calls_vessel FOREIGN KEY (vessel_id) REFERENCES vessels(id),
  CONSTRAINT fk_vessel_calls_port FOREIGN KEY (port_id) REFERENCES ports(id),
  CONSTRAINT fk_vessel_calls_customer FOREIGN KEY (customer_id) REFERENCES customers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pda_documents (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  pda_type ENUM('SALES', 'FDA') NOT NULL DEFAULT 'SALES',
  pda_no VARCHAR(180) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  branch_code VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  currency ENUM('IDR', 'USD') NOT NULL DEFAULT 'USD',
  exchange_rate DECIMAL(30,12) NOT NULL DEFAULT 0,
  eta VARCHAR(32) NOT NULL DEFAULT '',
  etd VARCHAR(32) NOT NULL DEFAULT '',
  eta_remarks TEXT NOT NULL,
  etd_remarks TEXT NOT NULL,
  item_draft JSON NOT NULL,
  approval_status ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'REVISION_REQUIRED') NOT NULL DEFAULT 'DRAFT',
  submitted_by VARCHAR(150) NULL,
  submitted_at DATETIME(3) NULL,
  reviewed_by VARCHAR(150) NULL,
  reviewed_at DATETIME(3) NULL,
  review_notes TEXT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (job_id, pda_type),
  INDEX idx_pda_documents_approval_status (approval_status),
  INDEX idx_pda_documents_branch (branch_code),
  CONSTRAINT fk_pda_documents_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE,
  CONSTRAINT fk_pda_documents_user FOREIGN KEY (created_by_user_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE pda_items (
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  pda_type ENUM('SALES', 'FDA') NOT NULL DEFAULT 'SALES',
  line_no INT UNSIGNED NOT NULL,
  category ENUM('SIGN_ON_CREW', 'SIGN_OFF_CREW', 'CREW_MUTATION', 'MEDICAL_TREATMENT', 'CREW_BRIEFING', 'DOCUMENTS_CERTIFICATE_RENEWAL', 'ATTENDING_SURVEYOR', 'ATTENDING_SUPERINTENDENT', 'ATTENDING_TECHNICIAN', 'BA_CHART', 'CASH_TO_MASTER', 'SUPPLY_PROVISION', 'DELIVERY_SPAREPART', 'DELIVERY_LIFERAFT_SUPPLY', 'AGENCY_FEE') NOT NULL,
  description VARCHAR(250) NOT NULL,
  quantity DECIMAL(18,6) NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  unit VARCHAR(80) NOT NULL DEFAULT '',
  price DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (price >= 0),
  remarks TEXT NOT NULL,
  vat_applied TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_pda_items_line (job_id, pda_type, line_no),
  CONSTRAINT fk_pda_items_document FOREIGN KEY (job_id, pda_type) REFERENCES pda_documents(job_id, pda_type) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE job_call_number_registry (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  registered_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE inquiries (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  inquiry_no VARCHAR(60) NOT NULL UNIQUE,
  inquiry_date DATE NOT NULL,
  purpose_of_call ENUM('CARGO_DISCHARGE', 'CARGO_LOADING', 'CARGO_OPERATIONS', 'SHIP_SERVICES_SUPPLIES', 'CREW_PASSENGER_OPERATIONS', 'TECHNICAL_EMERGENCY', 'PORT_SERVICE', 'HUSBANDRY_SERVICES', 'VESSEL_SUPPLIES', 'MAINTENANCE_WASTE_MANAGEMENT', 'ADMINISTRATIVE_SERVICES', 'BUNKERING', 'CREW_CHANGE_ONLY', 'REPAIR_MAINTENANCE') NOT NULL,
  eta DATETIME(3),
  etd DATETIME(3),
  eta_remarks TEXT,
  etd_remarks TEXT,
  cargo_quantity BIGINT,
  quantity_unit ENUM('MT', 'TON'),
  cargo_details TEXT NOT NULL,
  estimated_days BIGINT NOT NULL DEFAULT 0 CHECK (estimated_days >= 0),
  special_requirements TEXT,
  status ENUM('RECEIVED', 'EVALUATED', 'CONVERTED') NOT NULL DEFAULT 'RECEIVED',
  created_by VARCHAR(200) NOT NULL DEFAULT '',
  created_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  created_by_name VARCHAR(150),
  created_by_branch VARCHAR(150),
  created_by_branch_id SMALLINT UNSIGNED,
  CONSTRAINT fk_inquiries_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE,
  CONSTRAINT fk_inquiries_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
  INDEX idx_inquiries_branch_id (created_by_branch_id),
  CONSTRAINT fk_inquiries_branch FOREIGN KEY (created_by_branch_id) REFERENCES branches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE quotations (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quote_type ENUM('EPDA') NOT NULL,
  quote_no VARCHAR(80) NOT NULL UNIQUE,
  quote_date DATE NOT NULL,
  eta DATETIME(3),
  etd DATETIME(3),
  eta_remarks TEXT,
  etd_remarks TEXT,
  currency ENUM('IDR', 'USD') NOT NULL,
  exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (exchange_rate_usd_to_idr >= 0),
  pph23_applied BOOLEAN NOT NULL DEFAULT FALSE,
  global_vat_applied BOOLEAN NOT NULL DEFAULT FALSE,
  total_amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  status ENUM('DRAFT', 'SUBMITTED', 'APPROVED') NOT NULL DEFAULT 'DRAFT',
  UNIQUE KEY uq_quotations_job_type (job_id, quote_type),
  CONSTRAINT fk_quotations_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE quotation_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  quotation_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expense_item_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  entry_order INT NOT NULL,
  name VARCHAR(200) NOT NULL,
  category ENUM('PORT SERVICE', 'PORT EXPENSES', 'CLEARANCE IN/OUT', 'GENERAL EXPENSES', 'CREW EXPENSES', 'OWNER MATTER', 'AGENCY FEE') NOT NULL,
  basis TEXT,
  quantity DECIMAL(18,6) NOT NULL DEFAULT 1,
  amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  currency ENUM('IDR', 'USD') NOT NULL,
  tariff_type ENUM('FIXED', 'VARIABLE', 'QTY_CARGO'),
  calculation_basis ENUM('PER_GRT', 'PER_DAY', 'LUMP_SUM', 'PER_HOUR', 'PER_MOVE'),
  tariff_rate DECIMAL(30,12),
  remarks TEXT,
  vat_applied TINYINT(1) NOT NULL DEFAULT 0,
  pph23_applied TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_quotation_items_order (quotation_id, entry_order),
  CONSTRAINT fk_quotation_items_quotation FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE,
  CONSTRAINT fk_quotation_items_expense FOREIGN KEY (expense_item_id) REFERENCES expenses_items(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE crew_change_plans (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
  plan_date DATE NOT NULL,
  sign_on_count INT NOT NULL DEFAULT 0 CHECK (sign_on_count >= 0),
  sign_off_count INT NOT NULL DEFAULT 0 CHECK (sign_off_count >= 0),
  logistics_cost DECIMAL(30,12) NOT NULL DEFAULT 0,
  immigration_visa_cost DECIMAL(30,12) NOT NULL DEFAULT 0,
  transport_cost DECIMAL(30,12) NOT NULL DEFAULT 0,
  total_cost_usd DECIMAL(30,12) NOT NULL DEFAULT 0,
  total_cost_idr DECIMAL(30,12) NOT NULL DEFAULT 0,
  status ENUM('PLANNED', 'IN_TRANSIT', 'COMPLETED') NOT NULL DEFAULT 'PLANNED',
  CONSTRAINT fk_crew_change_plans_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE crew_members (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  crew_change_plan_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(150) NOT NULL,
  passport_number VARCHAR(80) NOT NULL,
  seaman_book VARCHAR(80) NOT NULL,
  rank VARCHAR(100) NOT NULL,
  nationality VARCHAR(100) NOT NULL,
  crew_type ENUM('SIGN_ON', 'SIGN_OFF') NOT NULL,
  flight_details TEXT,
  hotel_booked BOOLEAN NOT NULL DEFAULT FALSE,
  transit_cost_usd DECIMAL(30,12) NOT NULL DEFAULT 0,
  immigration_status ENUM('PENDING', 'CLEARED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  CONSTRAINT fk_crew_members_plan FOREIGN KEY (crew_change_plan_id) REFERENCES crew_change_plans(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE manager_approvals (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  approved_by_name VARCHAR(150),
  approved_at DATETIME(3),
  notes TEXT,
  CONSTRAINT fk_manager_approvals_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE operational_data (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  ata DATETIME(3),
  atb DATETIME(3),
  atd DATETIME(3),
  berth_zone_name VARCHAR(150),
  CONSTRAINT fk_operational_data_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE statements_of_fact (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  event_time DATETIME(3) NOT NULL,
  event VARCHAR(200) NOT NULL,
  remarks TEXT,
  INDEX idx_statements_of_fact_job_time (job_id, event_time),
  CONSTRAINT fk_statements_of_fact_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fda_records (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  fda_no VARCHAR(80) NOT NULL UNIQUE,
  fda_date DATE NOT NULL,
  eta DATETIME(3),
  etd DATETIME(3),
  eta_remarks TEXT,
  etd_remarks TEXT,
  currency ENUM('IDR', 'USD'),
  exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (exchange_rate_usd_to_idr >= 0),
  pph23_applied BOOLEAN NOT NULL DEFAULT FALSE,
  global_vat_applied BOOLEAN NOT NULL DEFAULT FALSE,
  final_billed_to_principal DECIMAL(30,12) NOT NULL DEFAULT 0,
  fda_approved BOOLEAN NOT NULL DEFAULT FALSE,
  advance_payment_at_approval DECIMAL(30,12),
  approval_status ENUM('DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'DRAFT',
  submitted_by_name VARCHAR(150),
  submitted_at DATETIME(3),
  approved_by_name VARCHAR(150),
  approved_at DATETIME(3),
  notes TEXT,
  pdf_file_name VARCHAR(255),
  pdf_data_url LONGTEXT,
  CONSTRAINT fk_fda_records_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE fda_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  entry_order INT UNSIGNED NOT NULL,
  item_code VARCHAR(100) NOT NULL,
  description VARCHAR(250) NOT NULL,
  category ENUM('PORT SERVICE', 'PORT EXPENSES', 'CLEARANCE IN/OUT', 'GENERAL EXPENSES', 'CREW EXPENSES', 'OWNER MATTER', 'AGENCY FEE') NOT NULL,
  vendor_name VARCHAR(200) NOT NULL DEFAULT '',
  invoice_or_voucher_no VARCHAR(100) NOT NULL DEFAULT '',
  cost_date DATE NOT NULL,
  quantity DECIMAL(18,6) NOT NULL DEFAULT 1,
  amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  currency ENUM('IDR', 'USD') NOT NULL,
  estimated_amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  tariff_type ENUM('FIXED', 'VARIABLE', 'QTY_CARGO'),
  calculation_basis ENUM('PER_GRT', 'PER_DAY', 'LUMP_SUM', 'PER_HOUR', 'PER_MOVE'),
  tariff_rate DECIMAL(30,12),
  tariff_description TEXT,
  variance_amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  status ENUM('PENDING_VERIFICATION', 'VERIFIED', 'APPROVED_BY_FDA') NOT NULL DEFAULT 'PENDING_VERIFICATION',
  attachment_name VARCHAR(255),
  attachment_data_url LONGTEXT,
  remarks TEXT,
  vat_applied TINYINT(1) NOT NULL DEFAULT 0,
  pph23_applied TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_fda_items_order (job_id, entry_order),
  CONSTRAINT fk_fda_items_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ap_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  voucher_no VARCHAR(100) NOT NULL,
  vendor_name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  currency ENUM('IDR', 'USD') NOT NULL,
  status ENUM('UNPAID', 'PARTIALLY_PAID', 'PAID') NOT NULL DEFAULT 'UNPAID',
  payment_ref VARCHAR(100),
  paid_date DATE,
  INDEX idx_ap_items_job_status (job_id, status),
  CONSTRAINT fk_ap_items_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE ar_items (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reference_no VARCHAR(100) NOT NULL,
  principal_name VARCHAR(200) NOT NULL,
  description TEXT NOT NULL,
  requested_amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  received_amount DECIMAL(30,12) NOT NULL DEFAULT 0,
  currency ENUM('IDR', 'USD') NOT NULL,
  received_date DATE,
  bank_account VARCHAR(150),
  status ENUM('AWAITING_REMITTANCE', 'RECEIVED', 'OVERDUE') NOT NULL DEFAULT 'AWAITING_REMITTANCE',
  INDEX idx_ar_items_job_status (job_id, status),
  CONSTRAINT fk_ar_items_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE principal_invoices (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  invoice_no VARCHAR(100) NOT NULL UNIQUE,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  total_amount_usd DECIMAL(30,12) NOT NULL DEFAULT 0,
  total_amount_idr DECIMAL(30,12) NOT NULL DEFAULT 0,
  advance_deducted_usd DECIMAL(30,12) NOT NULL DEFAULT 0,
  advance_deducted_idr DECIMAL(30,12) NOT NULL DEFAULT 0,
  balance_due_usd DECIMAL(30,12) NOT NULL DEFAULT 0,
  balance_due_idr DECIMAL(30,12) NOT NULL DEFAULT 0,
  status ENUM('DRAFT', 'ISSUED', 'SETTLED') NOT NULL DEFAULT 'DRAFT',
  pdf_generated BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT fk_principal_invoices_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE principal_receipts (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  received_date DATE NOT NULL,
  amount DECIMAL(30,12) NOT NULL CHECK (amount > 0),
  currency ENUM('IDR', 'USD') NOT NULL,
  exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (exchange_rate_usd_to_idr >= 0),
  payment_type ENUM('ADVANCE_PAYMENT', 'INVOICE') NOT NULL,
  refund_amount DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  refund_exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (refund_exchange_rate_usd_to_idr >= 0),
  refund_date DATE,
  refund_bank_reference VARCHAR(150),
  received_bank_account_id VARCHAR(100),
  received_bank_name VARCHAR(150),
  received_account_name VARCHAR(150),
  received_account_number VARCHAR(100),
  refund_bank_account_id VARCHAR(100),
  refund_bank_name VARCHAR(150),
  refund_account_name VARCHAR(150),
  refund_account_number VARCHAR(100),
  refund_status ENUM('NONE', 'PENDING', 'PAID') NOT NULL DEFAULT 'NONE',
  bank_remark TEXT NOT NULL,
  attachment_name VARCHAR(255),
  attachment_data_url LONGTEXT,
  INDEX idx_receipts_job_date (job_id, received_date),
  CONSTRAINT fk_principal_receipts_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accounts_receivable_entries (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  receipt_number VARCHAR(40) UNIQUE,
  journal_number VARCHAR(40) UNIQUE,
  branch_name VARCHAR(150) NOT NULL,
  branch_id SMALLINT UNSIGNED,
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin,
  invoice_type ENUM('FDA', 'FPDA'),
  invoice_no VARCHAR(180),
  payment_type ENUM('ADVANCE_PAYMENT', 'INVOICE') NOT NULL DEFAULT 'ADVANCE_PAYMENT',
  invoice_allocation_status ENUM('AUTO', 'MANUAL_REQUIRED', 'APPLIED', 'NOT_APPLICABLE') NOT NULL DEFAULT 'AUTO',
  income_date DATE NOT NULL,
  subject_data ENUM('OPERATIONAL', 'PRINCIPAL') NOT NULL DEFAULT 'PRINCIPAL',
  principal_name VARCHAR(200),
  vessel_name VARCHAR(200),
  pph23_amount_idr DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (pph23_amount_idr >= 0),
  coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  journal_lines JSON NULL,
  remark TEXT NOT NULL,
  bank_account_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  bank_name VARCHAR(200) NOT NULL,
  account_name VARCHAR(200) NOT NULL,
  account_number VARCHAR(80) NOT NULL,
  idr_amount DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (idr_amount >= 0),
  usd_amount DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (usd_amount >= 0),
  bank_charge DECIMAL(30,2) NOT NULL DEFAULT 0 CHECK (bank_charge >= 0),
  bank_charge_currency ENUM('IDR', 'USD') NOT NULL DEFAULT 'IDR',
  exchange_rate_usd_to_idr DECIMAL(30,12) NOT NULL DEFAULT 0 CHECK (exchange_rate_usd_to_idr >= 0),
  attachment_name VARCHAR(255) NOT NULL,
  attachment_data_url LONGTEXT NOT NULL,
  created_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  created_by_name VARCHAR(200) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_accounts_receivable_job_invoice (job_id, invoice_type, invoice_no),
  INDEX idx_accounts_receivable_invoice_allocation (job_id, invoice_allocation_status),
  INDEX idx_accounts_receivable_branch_date (branch_name, income_date),
  INDEX idx_accounts_receivable_branch_id_date (branch_id, income_date),
  INDEX idx_accounts_receivable_income_date (income_date),
  INDEX idx_accounts_receivable_coa (coa_id),
  CONSTRAINT fk_accounts_receivable_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id),
  CONSTRAINT fk_accounts_receivable_bank FOREIGN KEY (bank_account_id) REFERENCES bank_accounts(id) ON DELETE SET NULL,
  CONSTRAINT fk_accounts_receivable_coa FOREIGN KEY (coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounts_receivable_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE receivable_voucher_sequences (
  branch_code VARCHAR(10) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  period_key CHAR(6) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  last_number INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_code, period_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE finance_journal_sequences (
  branch_code VARCHAR(10) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  journal_year SMALLINT UNSIGNED NOT NULL,
  last_number INT UNSIGNED NOT NULL DEFAULT 0,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (branch_code, journal_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accounting_journal_sequences (
  branch_code VARCHAR(10) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  journal_year SMALLINT UNSIGNED NOT NULL,
  last_number INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (branch_code, journal_year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accounting_journals (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  journal_number VARCHAR(40) UNIQUE,
  source_type ENUM('PAYABLE', 'RECEIVABLE') NOT NULL,
  source_key VARCHAR(180) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  branch_id SMALLINT UNSIGNED NOT NULL,
  branch_name VARCHAR(150) NOT NULL,
  entry_date DATE NOT NULL,
  description TEXT NOT NULL,
  status ENUM('DRAFT', 'POSTED') NOT NULL DEFAULT 'DRAFT',
  created_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by_name VARCHAR(200) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  updated_by_name VARCHAR(200) NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  posted_by_user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  posted_by_name VARCHAR(200),
  posted_at DATETIME(3),
  UNIQUE KEY uq_accounting_journal_source (source_type, source_key),
  INDEX idx_accounting_journals_branch_date (branch_id, entry_date),
  INDEX idx_accounting_journals_status_date (status, entry_date),
  CONSTRAINT fk_accounting_journals_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_journals_creator FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_journals_updater FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_journals_poster FOREIGN KEY (posted_by_user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accounting_journal_lines (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  journal_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  line_no SMALLINT UNSIGNED NOT NULL,
  coa_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  memo VARCHAR(250) NOT NULL DEFAULT '',
  direction ENUM('DEBIT', 'CREDIT') NOT NULL,
  amount DECIMAL(30,2) NOT NULL CHECK (amount > 0),
  report_overrides JSON NULL,
  UNIQUE KEY uq_accounting_journal_line (journal_id, line_no),
  INDEX idx_accounting_journal_lines_coa (coa_id),
  CONSTRAINT fk_accounting_journal_lines_journal FOREIGN KEY (journal_id) REFERENCES accounting_journals(id) ON DELETE CASCADE,
  CONSTRAINT fk_accounting_journal_lines_coa FOREIGN KEY (coa_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE accounting_assets (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  asset_code VARCHAR(60) NOT NULL UNIQUE,
  asset_name VARCHAR(200) NOT NULL,
  category VARCHAR(120),
  acquisition_date DATE,
  acquisition_cost DECIMAL(20,2) NOT NULL DEFAULT 0.00,
  useful_life_months INT UNSIGNED NOT NULL DEFAULT 0,
  residual_value DECIMAL(20,2) NOT NULL DEFAULT 0.00,
  location VARCHAR(200),
  branch_id SMALLINT UNSIGNED NOT NULL,
  status ENUM('Aktif', 'Dijual', 'Dihapuskan') NOT NULL DEFAULT 'Aktif',
  coa_asset_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin,
  coa_depreciation_id VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_accounting_assets_branch_status (branch_id, status),
  INDEX idx_accounting_assets_acquisition_date (acquisition_date),
  CONSTRAINT fk_accounting_assets_branch FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_assets_asset_coa FOREIGN KEY (coa_asset_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_assets_depreciation_coa FOREIGN KEY (coa_depreciation_id) REFERENCES chart_of_accounts(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE closing_records (
  job_id VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  closed_at DATETIME(3),
  closed_by_name VARCHAR(150),
  post_voyage_remarks TEXT,
  CONSTRAINT fk_closing_records_job FOREIGN KEY (job_id) REFERENCES vessel_calls(job_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  logged_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  actor_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  actor_name VARCHAR(150) NOT NULL,
  actor_role ENUM('ADMIN', 'SALES', 'MANAGER_OPS', 'FDA', 'FINANCE', 'ACCOUNTING', 'DIRECTOR', 'HR_ADMINISTRASI', 'PEKERJA', 'HR_ADMINISTRASI_LGF', 'PEKERJA_LGF'),
  action VARCHAR(100) NOT NULL,
  entity VARCHAR(100) NOT NULL,
  entity_id VARCHAR(100),
  description TEXT NOT NULL,
  INDEX idx_audit_logs_entity (entity, entity_id),
  CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_employee_records (
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  employee_number VARCHAR(50) UNIQUE,
  date_of_birth DATE,
  birth_city VARCHAR(120),
  gender ENUM('MALE', 'FEMALE', 'OTHER'),
  address TEXT,
  emergency_contact_name VARCHAR(150),
  emergency_contact_phone VARCHAR(50),
  employment_status ENUM('ACTIVE', 'ON_LEAVE', 'RESIGNED') NOT NULL DEFAULT 'ACTIVE',
  religion ENUM('Islam', 'Kristen Protestan', 'Katolik', 'Hindu', 'Buddha', 'Konghucu') NULL,
  contract_type ENUM('PERMANENT', 'CONTRACT', 'PROBATION', 'INTERNSHIP', 'OTHER'),
  contract_start DATE,
  contract_end DATE,
  contract_duration_years DECIMAL(4,1),
  nik VARCHAR(20),
  npwp VARCHAR(30),
  bpjs_ketenagakerjaan VARCHAR(30),
  bpjs_kesehatan VARCHAR(30),
  payroll_account_number VARCHAR(50),
  payroll_bank_name VARCHAR(100),
  position VARCHAR(120),
  department VARCHAR(120),
  branch_id SMALLINT UNSIGNED NOT NULL,
  photo_content LONGBLOB,
  photo_mime_type VARCHAR(100),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_hr_employee_branch (branch_id),
  INDEX idx_hr_employee_status (employment_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payroll_batches (
  id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  period VARCHAR(7) NOT NULL,
  company_code VARCHAR(10) NOT NULL DEFAULT 'LGM',
  file_name VARCHAR(255) NOT NULL,
  status ENUM('DRAFT', 'FINAL') NOT NULL DEFAULT 'DRAFT',
  created_by VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_payroll_company_period (company_code, period),
  CONSTRAINT fk_payroll_batch_user FOREIGN KEY (created_by) REFERENCES users(id) ON UPDATE CASCADE ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE payroll_slips (
  id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  batch_id VARCHAR(40) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `NO` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `NOMOR PEKERJA` VARCHAR(50) NOT NULL,
  `NAMA` VARCHAR(150) NOT NULL,
  `CABANG` VARCHAR(150) NOT NULL DEFAULT '',
  `JABATAN` VARCHAR(120) DEFAULT NULL,
  `TGL MASUK` DATE NULL,
  `TGL LAHIR` DATE NULL,
  `BANK` VARCHAR(80) NOT NULL DEFAULT '',
  `NO REKENING` VARCHAR(80) NOT NULL DEFAULT '',
  `STATUS PTKP` VARCHAR(20) NOT NULL DEFAULT '',
  `ISTRI/SUAMI` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `ANAK` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `GAJI POKOK` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TUNJ MAKAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TUNJ TRANSPORT` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TUNJ JABATAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `LEMBUR` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `THR` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TUNJ PPh 21` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TOTAL PENDAPATAN DITERIMA` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `UPAH BPJS (PREMI DIDAFTARKAN)` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `PREMI JHT` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `PREMI JKM` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `PREMI JKK` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `PREMI JP` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TOTAL BPJS TK PERUSAHAAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `BPJS KESEHATAN PERUSAHAAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TOTAL PENDAPATAN TIDAK DITERIMA` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `GAJI BRUTO` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. BPJS TK PERUSAHAAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. BPJS KES PERUSAHAAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. BPJS TK KARYAWAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. BPJS KES KARYAWAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. PPh 21 DITANGGUNG` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. KARYAWAN / LOAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. TIDAK HADIR / TELAT` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `POT. THR` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TOTAL POTONGAN` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TAKE HOME PAY` DECIMAL(18,2) NOT NULL DEFAULT 0,
  `TERBILANG` VARCHAR(255) NOT NULL DEFAULT '',
  `MASUK` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `SAKIT` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `IZIN` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `CUTI` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `ALFA` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `OFF` SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  `SLIP NO` VARCHAR(50) NOT NULL,
  `PERIODE` VARCHAR(50) NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_payroll_batch_employee (batch_id, `NOMOR PEKERJA`),
  INDEX idx_payroll_slip_number (`NOMOR PEKERJA`),
  CONSTRAINT fk_payroll_slip_batch FOREIGN KEY (batch_id) REFERENCES payroll_batches(id) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_employee_history (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  event_type VARCHAR(50) NOT NULL,
  summary VARCHAR(500) NOT NULL,
  before_data JSON,
  after_data JSON,
  actor_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  actor_name VARCHAR(150) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_hr_history_employee (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_employee_documents (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  title VARCHAR(180) NOT NULL,
  category VARCHAR(60) NOT NULL,
  file_name VARCHAR(180) NOT NULL,
  mime_type VARCHAR(100) NOT NULL,
  file_size INT UNSIGNED NOT NULL,
  content LONGBLOB NOT NULL,
  uploaded_by_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  uploaded_by_name VARCHAR(150) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_hr_documents_employee (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_attendance (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  attendance_date DATE NOT NULL,
  status ENUM('PRESENT', 'ABSENT', 'REMOTE', 'LEAVE') NOT NULL,
  check_in TIME,
  check_in_at DATETIME(3),
  check_in_latitude DECIMAL(10,7),
  check_in_longitude DECIMAL(10,7),
  check_in_accuracy_meters DECIMAL(8,2),
  check_out TIME,
  check_out_at DATETIME(3),
  check_out_latitude DECIMAL(10,7),
  check_out_longitude DECIMAL(10,7),
  check_out_accuracy_meters DECIMAL(8,2),
  overtime_check_in_at DATETIME(3),
  overtime_check_in_latitude DECIMAL(10,7),
  overtime_check_in_longitude DECIMAL(10,7),
  overtime_check_in_accuracy_meters DECIMAL(8,2),
  overtime_check_out_at DATETIME(3),
  overtime_check_out_latitude DECIMAL(10,7),
  overtime_check_out_longitude DECIMAL(10,7),
  overtime_check_out_accuracy_meters DECIMAL(8,2),
  note VARCHAR(1000),
  updated_by_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  updated_by_name VARCHAR(150) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  UNIQUE KEY uq_hr_attendance_employee_date (user_id, attendance_date),
  INDEX idx_hr_attendance_date (attendance_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_leave_requests (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  leave_type ENUM('ANNUAL', 'BUSINESS_TRAVEL', 'SICK', 'PERSONAL', 'OTHER') NOT NULL,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  duration_days SMALLINT UNSIGNED,
  destination_city VARCHAR(120),
  transport_mode ENUM('CAR', 'PLANE', 'TRAIN', 'PUBLIC_BUS'),
  reason VARCHAR(2000) NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  review_note VARCHAR(1000),
  created_by_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_by_name VARCHAR(150) NOT NULL,
  reviewed_by_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  reviewed_by_name VARCHAR(150),
  reviewed_at DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_hr_leave_employee (user_id, starts_on),
  INDEX idx_hr_leave_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE hr_profile_change_requests (
  id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
  user_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  proposed_data JSON NOT NULL,
  status ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
  review_note VARCHAR(1000),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  reviewed_by_id VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin,
  reviewed_by_name VARCHAR(150),
  reviewed_at DATETIME(3),
  INDEX idx_hr_profile_request_employee (user_id, created_at),
  INDEX idx_hr_profile_request_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
