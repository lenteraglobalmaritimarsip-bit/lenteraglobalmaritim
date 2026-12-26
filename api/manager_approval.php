<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

function approvalJsonInput(): array
{
    $body = json_decode((string) file_get_contents('php://input'), true);
    return is_array($body) ? $body : [];
}

function approvalCsrfValid(array $user): bool
{
    $token = (string) ($_SERVER['HTTP_X_CSRF_TOKEN'] ?? '');
    return $token !== '' && !empty($_SESSION['csrf_token']) && hash_equals((string) $_SESSION['csrf_token'], $token);
}

try {
    requireMethod('POST');
    $user = requireAuthenticatedUser();
    if (($user['role'] ?? '') !== 'MANAGER_OPS') {
        jsonResponse(['error' => 'Hanya Manager OPS yang dapat menyetujui atau menolak Job'], 403);
    }
    if (!approvalCsrfValid($user)) {
        jsonResponse(['error' => 'Invalid CSRF token'], 403);
    }

    $body = approvalJsonInput();
    $jobId = trim((string) ($body['jobId'] ?? ''));
    $decision = strtoupper(trim((string) ($body['decision'] ?? '')));
    $notes = trim((string) ($body['notes'] ?? ''));
    $document = strtoupper(trim((string) ($body['document'] ?? 'JOB')));

    if ($jobId === '' || strlen($jobId) > 50
        || !in_array($decision, ['APPROVED', 'REJECTED'], true)
        || !in_array($document, ['JOB', 'FDA'], true)
        || strlen($notes) > 5000
        || ($decision === 'REJECTED' && $notes === '')) {
        jsonResponse(['error' => 'Data approval Job tidak valid'], 400);
    }

    $pdo = db();
    $pdo->beginTransaction();
    $lock = $pdo->prepare("SELECT GET_LOCK('maritimport_app_state', 15) AS locked");
    $lock->execute();
    if ((int) $lock->fetchColumn() !== 1) {
        $pdo->rollBack();
        jsonResponse(['error' => 'Database sedang sibuk. Ulangi approval.'], 409);
    }

    $jobQuery = $pdo->prepare(
        'SELECT vc.status, vc.current_stage, i.created_by_branch_id AS branch_id, i.created_by_branch AS branch_name, '
        . 'q.status AS epda_status, q.total_amount, i.purpose_of_call '
        . 'FROM vessel_calls vc '
        . 'LEFT JOIN quotations q ON q.job_id = vc.job_id AND q.quote_type = \'EPDA\' '
        . 'LEFT JOIN inquiries i ON i.job_id = vc.job_id '
        . 'WHERE vc.job_id = :job_id LIMIT 1 FOR UPDATE'
    );
    $jobQuery->execute(['job_id' => $jobId]);
    $job = $jobQuery->fetch();
    if (!$job) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        $pdo->rollBack();
        jsonResponse(['error' => 'Job/Vessel Call tidak ditemukan'], 404);
    }

    $approvalQuery = $pdo->prepare('SELECT status FROM manager_approvals WHERE job_id = :job_id LIMIT 1 FOR UPDATE');
    $approvalQuery->execute(['job_id' => $jobId]);
    $currentApproval = $approvalQuery->fetch();
    $currentStatus = strtoupper((string) (($currentApproval['status'] ?? 'PENDING')));
    if ($currentStatus === 'APPROVED') {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        $pdo->rollBack();
        jsonResponse(['error' => 'Job sudah disetujui Manager'], 409);
    }

    $managerBranchId = (string) ($user['branch_id'] ?? '');
    $jobBranchId = (string) ($job['branch_id'] ?? '');
    $managerBranchName = strtolower(trim((string) ($user['branch_name'] ?? '')));
    $jobBranchName = strtolower(trim((string) ($job['branch_name'] ?? '')));
    $branchMismatch = $managerBranchId !== '' && $jobBranchId !== ''
        ? $managerBranchId !== $jobBranchId
        : ($managerBranchName !== '' && $jobBranchName !== '' && $managerBranchName !== $jobBranchName);
    if ($branchMismatch) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        $pdo->rollBack();
        jsonResponse(['error' => 'Manager hanya dapat menyetujui Job pada branch-nya'], 403);
    }

    if ($document === 'FDA') {
        $fdaQuery = $pdo->prepare(
            'SELECT approval_status, fda_approved FROM fda_records WHERE job_id = :job_id LIMIT 1 FOR UPDATE'
        );
        $fdaQuery->execute(['job_id' => $jobId]);
        $fda = $fdaQuery->fetch();
        if (!$fda) {
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            $pdo->rollBack();
            jsonResponse(['error' => 'FDA tidak ditemukan'], 404);
        }
        $fdaStatus = strtoupper(trim((string) ($fda['approval_status'] ?? 'DRAFT')));
        if ($fdaStatus !== 'SUBMITTED' || !empty($fda['fda_approved'])) {
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            $pdo->rollBack();
            jsonResponse(['error' => 'FDA belum dikirim atau sudah diproses'], 409);
        }

        $approvedBy = trim((string) ($user['name'] ?? $user['username'] ?? 'Manager OPS'));
        $approvedAt = gmdate('Y-m-d\TH:i:s\Z');
        $pdo->prepare(
            'UPDATE fda_records SET fda_approved = :approved, approval_status = :status, '
            . 'approved_by_name = :approved_by, approved_at = UTC_TIMESTAMP(3), notes = :notes '
            . 'WHERE job_id = :job_id'
        )->execute([
            'approved' => $decision === 'APPROVED' ? 1 : 0,
            'status' => $decision,
            'approved_by' => $approvedBy,
            'notes' => $notes,
            'job_id' => $jobId,
        ]);
        $pdo->prepare(
            'UPDATE vessel_calls SET status = :status, current_stage = :stage, updated_at = UTC_TIMESTAMP(3) '
            . 'WHERE job_id = :job_id'
        )->execute([
            'status' => 'IN_PROGRESS',
            'stage' => $decision === 'APPROVED' ? 'AP_AR' : 'FDA',
            'job_id' => $jobId,
        ]);

        $auditId = 'AUD-' . bin2hex(random_bytes(10));
        $pdo->prepare(
            'INSERT INTO audit_logs (id, logged_at, actor_id, actor_name, actor_role, action, entity, entity_id, description) '
            . 'VALUES (:id, UTC_TIMESTAMP(3), :actor_id, :actor_name, :actor_role, :action, \'FDA_APPROVAL\', :entity_id, :description)'
        )->execute([
            'id' => $auditId,
            'actor_id' => (string) ($user['id'] ?? ''),
            'actor_name' => $approvedBy,
            'actor_role' => 'MANAGER_OPS',
            'action' => $decision,
            'entity_id' => $jobId,
            'description' => $decision === 'APPROVED'
                ? 'Manager menyetujui FDA untuk ' . $jobId
                : 'Manager mengembalikan FDA ' . $jobId . ' untuk revisi',
        ]);

        $advance = $pdo->exec('UPDATE app_state_meta SET revision = revision + 1 WHERE id = 1');
        if ($advance !== 1) throw new RuntimeException('Revision update failed');
        $revision = (string) $pdo->query('SELECT revision FROM app_state_meta WHERE id = 1')->fetchColumn();
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        $pdo->commit();
        jsonResponse([
            'status' => $decision,
            'revision' => $revision,
            'approvedBy' => $approvedBy,
            'approvedAt' => $approvedAt,
        ]);
    }

    $purpose = strtoupper(trim((string) ($job['purpose_of_call'] ?? '')));
    $crewOnly = in_array($purpose, ['CREW_CHANGE_ONLY', 'CREW_PASSENGER_OPERATIONS'], true)
        && (float) ($job['total_amount'] ?? 0) <= 0;

    if ($decision === 'APPROVED' && !$crewOnly && (string) ($job['epda_status'] ?? 'DRAFT') !== 'SUBMITTED') {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        $pdo->rollBack();
        jsonResponse(['error' => 'EPDA harus dikirim Sales sebelum Manager Approval'], 409);
    }

    $approvedBy = trim((string) ($user['name'] ?? $user['username'] ?? 'Manager OPS'));
    $approvedAt = gmdate('Y-m-d\TH:i:s\Z');

    $pdo->prepare(
        'INSERT INTO manager_approvals (job_id, status, approved_by_name, approved_at, notes) '
        . 'VALUES (:job_id, :status, :approved_by, UTC_TIMESTAMP(3), :notes) '
        . 'ON DUPLICATE KEY UPDATE status = VALUES(status), approved_by_name = VALUES(approved_by_name), '
        . 'approved_at = VALUES(approved_at), notes = VALUES(notes)'
    )->execute([
        'job_id' => $jobId,
        'status' => $decision,
        'approved_by' => $approvedBy,
        'notes' => $notes,
    ]);

    if ($decision === 'APPROVED') {
        $pdo->prepare(
            'UPDATE vessel_calls SET status = :status, current_stage = :stage, updated_at = UTC_TIMESTAMP(3) '
            . 'WHERE job_id = :job_id'
        )->execute([
            'status' => 'APPROVED',
            'stage' => 'OPERATIONAL',
            'job_id' => $jobId,
        ]);
        if (!$crewOnly) {
            $pdo->prepare(
                "UPDATE quotations SET status = 'APPROVED' "
                . "WHERE job_id = :job_id AND quote_type = 'EPDA'"
            )->execute(['job_id' => $jobId]);
        }
    } else {
        $pdo->prepare(
            'UPDATE vessel_calls SET status = :status, current_stage = :stage, updated_at = UTC_TIMESTAMP(3) '
            . 'WHERE job_id = :job_id'
        )->execute([
            'status' => 'INQUIRY',
            'stage' => 'QUOTATION',
            'job_id' => $jobId,
        ]);
        $pdo->prepare(
            "UPDATE quotations SET status = 'DRAFT' "
            . "WHERE job_id = :job_id AND quote_type = 'EPDA'"
        )->execute(['job_id' => $jobId]);
    }

    $auditId = 'AUD-' . bin2hex(random_bytes(10));
    $pdo->prepare(
        'INSERT INTO audit_logs (id, logged_at, actor_id, actor_name, actor_role, action, entity, entity_id, description) '
        . 'VALUES (:id, UTC_TIMESTAMP(3), :actor_id, :actor_name, :actor_role, :action, \'MANAGER_APPROVAL\', :entity_id, :description)'
    )->execute([
        'id' => $auditId,
        'actor_id' => (string) ($user['id'] ?? ''),
        'actor_name' => $approvedBy,
        'actor_role' => 'MANAGER_OPS',
        'action' => $decision,
        'entity_id' => $jobId,
        'description' => $decision === 'APPROVED'
            ? ($crewOnly ? 'Manager menyetujui Job crew-only ' . $jobId : 'Manager menyetujui EPDA untuk ' . $jobId)
            : 'Manager mengembalikan Job ' . $jobId . ' untuk revisi',
    ]);

    $advance = $pdo->exec('UPDATE app_state_meta SET revision = revision + 1 WHERE id = 1');
    if ($advance !== 1) throw new RuntimeException('Revision update failed');
    $revision = (string) $pdo->query('SELECT revision FROM app_state_meta WHERE id = 1')->fetchColumn();

    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    $pdo->commit();
    jsonResponse([
        'status' => $decision,
        'revision' => $revision,
        'approvedBy' => $approvedBy,
        'approvedAt' => $approvedAt,
    ]);
} catch (PDOException $error) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    error_log('Manager approval database error: ' . $error->getMessage());
    jsonResponse([
        'error' => 'Database approval Job gagal',
        'details' => $error->getMessage(),
    ], 500);
} catch (Throwable $error) {
    if (isset($pdo) && $pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    error_log('Manager approval error: ' . $error->getMessage());
    jsonResponse(['error' => 'Approval Job gagal'], 500);
}
