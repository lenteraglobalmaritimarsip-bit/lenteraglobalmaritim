<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

final class PaymentVoucherReviewException extends RuntimeException
{
}

$lockAcquired = false;
$pdo = null;

try {
    requireMethod('POST');
    requireCsrfToken();
    $actor = requireAuthenticatedUser();
    if (!in_array($actor['role'] ?? '', ['MANAGER_OPS', 'DIRECTOR'], true)) {
        jsonResponse(['error' => 'Role Anda tidak dapat menyetujui payment voucher.'], 403);
    }

    $body = requestJson();
    $voucherId = trim((string) ($body['voucherId'] ?? ''));
    $decision = (string) ($body['decision'] ?? '');
    $note = trim((string) ($body['note'] ?? ''));
    if ($voucherId === '' || !in_array($decision, ['APPROVED', 'REJECTED'], true)) {
        jsonResponse(['error' => 'Data keputusan voucher tidak valid.'], 400);
    }
    if ($decision === 'REJECTED' && $note === '') {
        jsonResponse(['error' => 'Alasan penolakan wajib diisi.'], 400);
    }

    $pdo = db();
    $lockAcquired = (int) $pdo->query("SELECT GET_LOCK('maritimport_app_state', 10)")->fetchColumn() === 1;
    if (!$lockAcquired) jsonResponse(['error' => 'Database sedang memproses perubahan lain. Coba lagi sebentar.'], 503);

    $pdo->beginTransaction();
    $voucherQuery = $pdo->prepare(
        'SELECT request_number, status, approval_target_role, approval_target_user_id
         FROM payment_vouchers
         WHERE id = :id
         FOR UPDATE'
    );
    $voucherQuery->execute(['id' => $voucherId]);
    $voucher = $voucherQuery->fetch();
    if (!$voucher) throw new PaymentVoucherReviewException('Payment Voucher tidak ditemukan.', 404);
    if (($voucher['status'] ?? '') !== 'PENDING_MANAGER') {
        throw new PaymentVoucherReviewException('Voucher ini tidak sedang menunggu persetujuan.', 409);
    }

    $targetUserId = trim((string) ($voucher['approval_target_user_id'] ?? ''));
    $targetRole = trim((string) ($voucher['approval_target_role'] ?? ''));
    if ($targetUserId !== '') {
        if ($targetUserId !== (string) ($actor['id'] ?? '') || $targetRole !== (string) ($actor['role'] ?? '')) {
            throw new PaymentVoucherReviewException('Voucher ini hanya dapat diproses oleh user approver yang dituju.', 403);
        }
    } elseif (($actor['role'] ?? '') !== 'MANAGER_OPS') {
        throw new PaymentVoucherReviewException('Voucher ini tidak ditujukan kepada user Anda.', 403);
    }

    $nameQuery = $pdo->prepare('SELECT name FROM users WHERE id = :id AND status = \'ACTIVE\' LIMIT 1');
    $nameQuery->execute(['id' => $actor['id']]);
    $reviewer = $nameQuery->fetchColumn();
    if (!is_string($reviewer) || trim($reviewer) === '') {
        throw new PaymentVoucherReviewException('Akun approver tidak aktif. Hubungi administrator.', 401);
    }

    $reviewedAt = gmdate('Y-m-d H:i:s');
    $update = $pdo->prepare(
        'UPDATE payment_vouchers
         SET status = :status, manager_note = :manager_note, reviewed_by = :reviewed_by, reviewed_at = :reviewed_at
         WHERE id = :id AND status = \'PENDING_MANAGER\''
    );
    $update->execute([
        'status' => $decision,
        'manager_note' => $note,
        'reviewed_by' => $reviewer,
        'reviewed_at' => $reviewedAt,
        'id' => $voucherId,
    ]);
    if ($update->rowCount() !== 1) {
        throw new PaymentVoucherReviewException('Voucher berubah saat diproses. Muat ulang sebelum mencoba lagi.', 409);
    }

    $audit = $pdo->prepare(
        'INSERT INTO audit_logs (id, logged_at, actor_id, actor_name, actor_role, action, entity, entity_id, description)
         VALUES (:id, :logged_at, :actor_id, :actor_name, :actor_role, :action, :entity, :entity_id, :description)'
    );
    $audit->execute([
        'id' => 'AUD-' . bin2hex(random_bytes(12)),
        'logged_at' => $reviewedAt,
        'actor_id' => $actor['id'],
        'actor_name' => $reviewer,
        'actor_role' => $actor['role'],
        'action' => $decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
        'entity' => 'PAYMENT_VOUCHER',
        'entity_id' => $voucherId,
        'description' => 'Payment voucher ' . $voucher['request_number'] . ' ' . $decision,
    ]);

    $revision = advanceApplicationStateRevision($pdo);
    $pdo->commit();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    $lockAcquired = false;
    jsonResponse(['ok' => true, 'revision' => $revision]);
} catch (PaymentVoucherReviewException $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    jsonResponse(['error' => $error->getMessage()], $error->getCode() ?: 400);
} catch (PDOException $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('MaritimPort voucher review database error: ' . $error->getMessage());
    jsonResponse(['error' => 'Voucher review database operation failed'], 500);
} catch (Throwable $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('MaritimPort voucher review error: ' . $error->getMessage());
    jsonResponse(['error' => 'Voucher review failed'], 500);
}
