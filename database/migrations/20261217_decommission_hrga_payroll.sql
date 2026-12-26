-- Permanently removes the legacy HR/worker and payroll subsystem.
-- Confirm a verified full database backup before running this migration.
-- This preserves unrelated operational records and refuses to continue if a
-- retired account is referenced by a PDA document or Accounting journal.

DELIMITER //

DROP PROCEDURE IF EXISTS lgm_decommission_hrga_assert_no_role_user_references_20261217//
CREATE PROCEDURE lgm_decommission_hrga_assert_no_role_user_references_20261217()
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pda_documents d
    JOIN users u ON u.id = d.created_by_user_id
    WHERE u.role IN ('HR_ADMINISTRASI', 'HR_ADMINISTRASI_LGF', 'PEKERJA', 'PEKERJA_LGF')
    LIMIT 1
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'HR role accounts are referenced by PDA documents; reassign or retain those accounts before decommissioning.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM accounting_journals j
    JOIN users u ON u.id IN (j.created_by_user_id, j.updated_by_user_id, j.posted_by_user_id)
    WHERE u.role IN ('HR_ADMINISTRASI', 'HR_ADMINISTRASI_LGF', 'PEKERJA', 'PEKERJA_LGF')
    LIMIT 1
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'HR role accounts are referenced by Accounting journals; reassign or retain those accounts before decommissioning.';
  END IF;
END//

CALL lgm_decommission_hrga_assert_no_role_user_references_20261217()//
DROP PROCEDURE lgm_decommission_hrga_assert_no_role_user_references_20261217//

DELIMITER ;

DELETE FROM audit_logs
WHERE actor_role IN ('HR_ADMINISTRASI', 'HR_ADMINISTRASI_LGF', 'PEKERJA', 'PEKERJA_LGF')
   OR entity IN ('HR_EMPLOYEE', 'PAYROLL_BATCH');

DROP TABLE IF EXISTS
  payroll_slips,
  payroll_batches,
  hr_profile_change_requests,
  hr_leave_requests,
  hr_attendance,
  hr_employee_documents,
  hr_employee_history,
  hr_employee_records;

DELETE FROM users
WHERE role IN ('HR_ADMINISTRASI', 'HR_ADMINISTRASI_LGF', 'PEKERJA', 'PEKERJA_LGF');

ALTER TABLE users
  MODIFY COLUMN role ENUM('ADMIN', 'SALES', 'MANAGER_OPS', 'FDA', 'FINANCE', 'ACCOUNTING', 'DIRECTOR') NOT NULL;

ALTER TABLE audit_logs
  MODIFY COLUMN actor_role ENUM('ADMIN', 'SALES', 'MANAGER_OPS', 'FDA', 'FINANCE', 'ACCOUNTING', 'DIRECTOR') NULL;
