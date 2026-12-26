<?php

declare(strict_types=1);

require __DIR__ . '/repository.php';

function stateResponseCacheFile(string $revision): string
{
    $cacheDirectory = sys_get_temp_dir() . DIRECTORY_SEPARATOR . 'lgm_state_cache';
    if (!is_dir($cacheDirectory)) {
        @mkdir($cacheDirectory, 0775, true);
    }
    $role = '';
    if (!empty($_SESSION['user']['role'])) {
        $role = strtoupper(trim((string) $_SESSION['user']['role']));
    }
    $scope = sprintf(
        '%s:%s:%s',
        (string) ($_SERVER['HTTP_HOST'] ?? 'lgm'),
        (string) (getenv('DB_NAME') ?: ''),
        $role,
    );
    return $cacheDirectory . DIRECTORY_SEPARATOR
        . substr(hash('sha256', $scope), 0, 16)
        . '_v2_'
        . '_'
        . preg_replace('/[^0-9]/', '', $revision)
        . '.json';
}

function readStateResponseCache(string $revision): ?array
{
    $cacheFile = stateResponseCacheFile($revision);
    if (!is_file($cacheFile) || !is_readable($cacheFile)) return null;
    $raw = @file_get_contents($cacheFile);
    if ($raw === false || $raw === '') return null;
    $payload = json_decode($raw, true);
    return is_array($payload) ? $payload : null;
}

function writeStateResponseCache(string $revision, array $payload): void
{
    $cacheFile = stateResponseCacheFile($revision);
    $directory = dirname($cacheFile);
    if (!is_dir($directory)) return;
    $raw = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if (!is_string($raw)) return;
    $temporary = $cacheFile . '.' . bin2hex(random_bytes(6)) . '.tmp';
    if (@file_put_contents($temporary, $raw, LOCK_EX) !== false) {
        @rename($temporary, $cacheFile);
    } else {
        @unlink($temporary);
    }
}


function branchNameKey(?string $branch): string
{
    return strtolower(trim(preg_replace('/\s+/', ' ', (string) ($branch ?? ''))));
}

function branchIdKey(?string $branchId): string
{
    $value = trim((string) ($branchId ?? ''));
    return $value !== '' && ctype_digit($value) ? str_pad((string) (int) $value, 3, '0', STR_PAD_LEFT) : '';
}

function validBranchSelection(?string $branchId, ?string $branchCode): bool
{
    if ($branchId === null || trim($branchId) === '') return false;
    $query = db()->prepare('SELECT code FROM branches WHERE id = :id AND is_active = 1 LIMIT 1');
    $query->execute(['id' => trim($branchId)]);
    $code = $query->fetchColumn();
    return is_string($code) && branchNameKey($code) === branchNameKey($branchCode);
}

function canonicalizeJsonValue(mixed $value): mixed
{
    if (!is_array($value)) return $value;
    $keys = array_keys($value);
    $isList = $keys === [] || $keys === range(0, count($keys) - 1);
    if (!$isList) ksort($value, SORT_STRING);
    foreach ($value as $key => $child) $value[$key] = canonicalizeJsonValue($child);
    return $value;
}

function sameJsonValue(mixed $left, mixed $right): bool
{
    $leftJson = json_encode(canonicalizeJsonValue($left), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $rightJson = json_encode(canonicalizeJsonValue($right), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    return $leftJson !== false && $rightJson !== false && $leftJson === $rightJson;
}

function isJktFinanceActor(array $actor): bool
{
    return ($actor['role'] ?? '') === 'FINANCE'
        && validBranchSelection((string) ($actor['branch_id'] ?? ''), 'JKT');
}

function normalizedManagerApproval(array $approval): array
{
    $normalized = [
        'status' => (string) ($approval['status'] ?? 'PENDING'),
        'approvedBy' => trim((string) ($approval['approvedBy'] ?? '')),
        'approvedAt' => (string) ($approval['approvedAt'] ?? ''),
        'notes' => trim((string) ($approval['notes'] ?? '')),
    ];
    foreach ($approval as $key => $value) {
        if ($key !== 'allowedMarginTolerancePct' && !array_key_exists($key, $normalized)) $normalized[$key] = $value;
    }
    ksort($normalized);
    return $normalized;
}

function isPaymentVoucherApprovalOnlyChange(array $newVoucher, array $oldVoucher): bool
{
    foreach (['status', 'managerNote', 'reviewedBy', 'reviewedAt'] as $field) {
        unset($newVoucher[$field], $oldVoucher[$field]);
    }
    return sameJsonValue($newVoucher, $oldVoucher);
}

function validatePaymentVoucherApprovalTargets(array $newState, array $oldState, array $actor): ?string
{
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    $users = [];
    foreach ($newState['users'] ?? [] as $user) {
        if (isset($user['id'])) $users[(string) $user['id']] = $user;
    }
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        $id = (string) ($voucher['id'] ?? '');
        $oldVoucher = $oldVouchers[$id] ?? null;
        $targetRole = trim((string) ($voucher['approvalTargetRole'] ?? ''));
        $targetUserId = trim((string) ($voucher['approvalTargetUserId'] ?? ''));
        $targetName = trim((string) ($voucher['approvalTargetName'] ?? ''));

        if ($oldVoucher !== null) {
            foreach (['approvalTargetRole', 'approvalTargetUserId', 'approvalTargetName'] as $field) {
                if ((string) ($voucher[$field] ?? '') !== (string) ($oldVoucher[$field] ?? '')) {
                    return 'Tujuan approval tidak dapat diubah setelah voucher dikirim.';
                }
            }
            continue;
        }

        if (($actor['role'] ?? '') === 'FINANCE' && (($voucher['jobInfo'] ?? '') === 'OPERASIONAL')
            && ($targetRole === '' || $targetUserId === '')) {
            return 'Pilih user tujuan approval sebelum mengirim voucher Finance.';
        }
        if ($targetRole === '' && $targetUserId === '' && $targetName === '') continue;
        if (!in_array($targetRole, ['MANAGER_OPS', 'DIRECTOR'], true) || $targetUserId === '' || $targetName === '') {
            return 'Tujuan approval voucher tidak valid.';
        }
        $targetUser = $users[$targetUserId] ?? null;
        if ($targetUser === null || ($targetUser['status'] ?? '') !== 'ACTIVE'
            || ($targetUser['role'] ?? '') !== $targetRole
            || trim((string) ($targetUser['name'] ?? '')) !== $targetName) {
            return 'User approver harus aktif dan sesuai dengan role tujuan.';
        }
        if ($targetRole === 'MANAGER_OPS') {
            $voucherBranchId = branchIdKey((string) ($voucher['branchId'] ?? ''));
            $managerBranchId = branchIdKey((string) ($targetUser['branchId'] ?? ''));
            $sameBranch = $voucherBranchId !== '' && $managerBranchId !== ''
                ? $voucherBranchId === $managerBranchId
                : branchNameKey((string) ($voucher['branchName'] ?? '')) === branchNameKey((string) ($targetUser['branch'] ?? ''));
            if (!$sameBranch) return 'User Manager Branch harus berasal dari branch voucher.';
        }
    }
    return null;
}

function validatePaymentVoucherApprovalChanges(array $newState, array $oldState, array $actor): ?string
{
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    $approvalChanged = false;
    $approvalDecisions = [];
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        $id = (string) ($voucher['id'] ?? '');
        $oldVoucher = $oldVouchers[$id] ?? null;
        if ($oldVoucher === null) {
            if (($actor['role'] ?? '') === 'DIRECTOR') return 'Direktur hanya dapat menyetujui voucher yang sudah ada.';
            continue;
        }
        $oldStatus = (string) ($oldVoucher['status'] ?? 'PENDING_MANAGER');
        $newStatus = (string) ($voucher['status'] ?? 'PENDING_MANAGER');
        $isDecision = $oldStatus === 'PENDING_MANAGER' && in_array($newStatus, ['APPROVED', 'REJECTED'], true);
        $isFinancePaymentRejection = $oldStatus === 'APPROVED' && $newStatus === 'REJECTED';

        if ($isFinancePaymentRejection) {
            $note = trim((string) ($voucher['managerNote'] ?? ''));
            $noteLength = function_exists('mb_strlen') ? mb_strlen($note, 'UTF-8') : strlen($note);
            $reviewedAt = trim((string) ($voucher['reviewedAt'] ?? ''));
            if (($actor['role'] ?? '') !== 'FINANCE') {
                return 'Hanya Finance yang dapat mengembalikan voucher yang menunggu pembayaran.';
            }
            if (!isPaymentVoucherApprovalOnlyChange($voucher, $oldVoucher)) {
                return 'Penolakan pembayaran hanya boleh mengubah status dan catatan penolakan.';
            }
            if ($note === '' || $noteLength > 1000) {
                return 'Alasan penolakan wajib diisi dan maksimal 1000 karakter.';
            }
            if (trim((string) ($voucher['reviewedBy'] ?? '')) !== trim((string) ($actor['name'] ?? ''))) {
                return 'Nama Finance tidak sesuai dengan akun yang sedang login.';
            }
            if ($reviewedAt === '' || strtotime($reviewedAt) === false) {
                return 'Waktu penolakan Finance wajib dicatat.';
            }
            continue;
        }

        if ($isDecision) {
            $approvalChanged = true;
            if (!isPaymentVoucherApprovalOnlyChange($voucher, $oldVoucher)) {
                return 'Persetujuan voucher tidak boleh mengubah data selain keputusan approval.';
            }
            if (!in_array(($actor['role'] ?? ''), ['MANAGER_OPS', 'DIRECTOR'], true)) {
                return 'Role Anda tidak dapat menyetujui payment voucher.';
            }
            $targetRole = (string) ($voucher['approvalTargetRole'] ?? '');
            $targetUserId = (string) ($voucher['approvalTargetUserId'] ?? '');
            if ($targetUserId !== '') {
                if ($targetUserId !== (string) ($actor['id'] ?? '') || $targetRole !== (string) ($actor['role'] ?? '')) {
                    return 'Voucher ini hanya dapat diproses oleh user approver yang dituju.';
                }
            } elseif (($actor['role'] ?? '') !== 'MANAGER_OPS') {
                return 'Voucher ini tidak ditujukan kepada user Anda.';
            }
            if (trim((string) ($voucher['reviewedBy'] ?? '')) !== trim((string) ($actor['name'] ?? ''))) {
                return 'Nama approver tidak sesuai dengan akun yang sedang login.';
            }
            if (trim((string) ($voucher['reviewedAt'] ?? '')) === '') {
                return 'Waktu persetujuan wajib dicatat.';
            }
            if (strtotime((string) $voucher['reviewedAt']) === false) {
                return 'Waktu persetujuan tidak valid.';
            }
            if ($newStatus === 'REJECTED' && trim((string) ($voucher['managerNote'] ?? '')) === '') {
                return 'Alasan penolakan wajib diisi.';
            }
            $approvalDecisions[$id] = $newStatus;
            continue;
        }

        if (in_array($newStatus, ['APPROVED', 'REJECTED'], true) && $newStatus !== $oldStatus) {
            return 'Voucher tidak sedang menunggu persetujuan.';
        }
        $approvalMetadataChanged = false;
        foreach (['managerNote', 'reviewedBy', 'reviewedAt'] as $field) {
            if ((string) ($voucher[$field] ?? '') !== (string) ($oldVoucher[$field] ?? '')) {
                $approvalMetadataChanged = true;
                break;
            }
        }
        $isRejectedResubmission = $oldStatus === 'REJECTED' && $newStatus === 'PENDING_MANAGER'
            && in_array(($actor['role'] ?? ''), ['FDA', 'FINANCE'], true)
            && trim((string) ($voucher['managerNote'] ?? '')) === ''
            && trim((string) ($voucher['reviewedBy'] ?? '')) === ''
            && trim((string) ($voucher['reviewedAt'] ?? '')) === '';
        if ($approvalMetadataChanged && !$isRejectedResubmission) {
            return 'Informasi review hanya dapat diubah saat approver mengambil keputusan.';
        }
        if (($actor['role'] ?? '') === 'DIRECTOR' && !sameJsonValue($voucher, $oldVoucher)) {
            return 'Direktur hanya dapat menyetujui atau menolak voucher yang ditujukan kepadanya.';
        }
    }
    if (($actor['role'] ?? '') === 'DIRECTOR') {
        $newVoucherIds = array_fill_keys(array_map(
            static fn (array $voucher): string => (string) ($voucher['id'] ?? ''),
            $newState['paymentVouchers'] ?? [],
        ), true);
        foreach (array_keys($oldVouchers) as $id) {
            if (!isset($newVoucherIds[$id])) return 'Direktur tidak dapat menghapus voucher.';
        }
        $newStateWithoutVoucherApproval = $newState;
        $oldStateWithoutVoucherApproval = $oldState;
        $newCorrectionRequestsByBatch = [];
        foreach ($newState['paymentBatches'] ?? [] as $batch) {
            $batchId = (string) ($batch['id'] ?? '');
            if ($batchId !== '') $newCorrectionRequestsByBatch[$batchId] = $batch['correctionRequests'] ?? [];
        }
        $oldCorrectionRequestsByBatch = [];
        foreach ($oldState['paymentBatches'] ?? [] as $batch) {
            $batchId = (string) ($batch['id'] ?? '');
            if ($batchId !== '') $oldCorrectionRequestsByBatch[$batchId] = $batch['correctionRequests'] ?? [];
        }
        $paymentBatchCorrectionsChanged = !sameJsonValue($newCorrectionRequestsByBatch, $oldCorrectionRequestsByBatch);
        if ($paymentBatchCorrectionsChanged) {
            unset($newStateWithoutVoucherApproval['paymentBatches'], $oldStateWithoutVoucherApproval['paymentBatches']);
        }
        foreach (['paymentVouchers', 'auditLogs', 'currentRole', 'selectedJobId'] as $key) {
            unset($newStateWithoutVoucherApproval[$key], $oldStateWithoutVoucherApproval[$key]);
        }
        if (!sameJsonValue($newStateWithoutVoucherApproval, $oldStateWithoutVoucherApproval)
            || (!$approvalChanged && !$paymentBatchCorrectionsChanged)
            || ($approvalChanged && $paymentBatchCorrectionsChanged)) {
            return 'Akun Direktur hanya dapat menyimpan keputusan approval voucher.';
        }
        $oldAuditLogs = [];
        foreach ($oldState['auditLogs'] ?? [] as $log) {
            if (isset($log['id'])) $oldAuditLogs[(string) $log['id']] = $log;
        }
        $newAuditLogs = [];
        $newApprovalLogs = [];
        foreach ($newState['auditLogs'] ?? [] as $log) {
            $logId = (string) ($log['id'] ?? '');
            if ($logId === '' || isset($newAuditLogs[$logId])) return 'Audit approval voucher tidak valid.';
            $newAuditLogs[$logId] = $log;
            if (!isset($oldAuditLogs[$logId])) $newApprovalLogs[] = $log;
            elseif (json_encode($oldAuditLogs[$logId]) !== json_encode($log)) return 'Riwayat audit yang sudah ada tidak dapat diubah.';
        }
        if (count($newApprovalLogs) !== count($approvalDecisions)) return 'Setiap keputusan harus memiliki catatan audit.';
        $permanentAuditIds = [];
        $recentAuditIds = [];
        foreach ($oldState['auditLogs'] ?? [] as $log) {
            $logId = (string) ($log['id'] ?? '');
            if (($log['entity'] ?? '') === 'VESSEL_CALL' && ($log['action'] ?? '') === 'DELETE') {
                $permanentAuditIds[] = $logId;
            } else {
                $recentAuditIds[] = $logId;
            }
        }
        $recentCapacity = max(0, 1000 - count($permanentAuditIds));
        $retainedRecentIds = array_slice($recentAuditIds, 0, max(0, $recentCapacity - count($newApprovalLogs)));
        foreach (array_merge($permanentAuditIds, $retainedRecentIds) as $logId) {
            if (!isset($newAuditLogs[$logId])) return 'Riwayat audit yang sudah ada tidak dapat dihapus.';
        }
        foreach ($newApprovalLogs as $log) {
            $voucherId = (string) ($log['entityId'] ?? '');
            $expectedAction = ($approvalDecisions[$voucherId] ?? '') === 'APPROVED' ? 'APPROVE' : 'REJECT';
            if (!isset($approvalDecisions[$voucherId])
                || ($log['entity'] ?? '') !== 'PAYMENT_VOUCHER'
                || ($log['actorId'] ?? '') !== ($actor['id'] ?? '')
                || ($log['actorName'] ?? '') !== ($actor['name'] ?? '')
                || ($log['role'] ?? '') !== 'DIRECTOR'
                || ($log['action'] ?? '') !== $expectedAction) {
                return 'Catatan audit harus sesuai dengan user dan keputusan approval.';
            }
        }
    }
    return null;
}

function validatePaymentVoucherPaymentHistories(array $newState, array $oldState): ?string
{
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        $id = (string) ($voucher['id'] ?? '');
        if (!isset($oldVouchers[$id])) continue;
        $oldVoucher = $oldVouchers[$id];
        $oldHistory = $oldVoucher['paymentHistory'] ?? [];
        $newHistory = $voucher['paymentHistory'] ?? [];
        if (!is_array($oldHistory) || !is_array($newHistory)) {
            return 'Payment history data is invalid.';
        }
        if (json_encode($oldHistory) !== json_encode($newHistory)) {
            $isNewPayment = ($oldVoucher['status'] ?? '') !== 'PAID'
                && ($voucher['status'] ?? '') === 'PAID'
                && count($newHistory) === count($oldHistory) + 1
                && array_slice($newHistory, 0, count($oldHistory)) === $oldHistory;
            if (!$isNewPayment) return 'Payment history cannot be changed.';

            $payment = $newHistory[count($newHistory) - 1] ?? null;
            $signerName = is_array($payment) ? trim((string) ($payment['accountingSignerName'] ?? '')) : '';
            $activeDirector = false;
            foreach ($oldState['users'] ?? [] as $user) {
                if (($user['role'] ?? '') === 'DIRECTOR'
                    && ($user['status'] ?? '') === 'ACTIVE'
                    && ($user['name'] ?? '') === $signerName) {
                    $activeDirector = true;
                    break;
                }
            }
            if (!$activeDirector
                || ($payment['paidBy'] ?? '') !== ($voucher['paidBy'] ?? '')
                || ($payment['paidAt'] ?? '') !== ($voucher['paidAt'] ?? '')) {
                return 'A valid payment record with an active Director signer is required.';
            }
        }
    }
    return null;
}

function validatePaymentVoucherBankCurrencies(array $newState, array $oldState): ?string
{
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    $bankAccounts = [];
    foreach ($oldState['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $bankAccounts[(string) $account['id']] = $account;
    }
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        $id = (string) ($voucher['id'] ?? '');
        $oldVoucher = $oldVouchers[$id] ?? null;
        if (($voucher['status'] ?? '') !== 'PAID' || ($oldVoucher['status'] ?? '') === 'PAID') continue;
        $currency = (string) ($voucher['currency'] ?? 'IDR');
        $accountId = (string) ($voucher['paidFromBankAccountId'] ?? '');
        $account = $bankAccounts[$accountId] ?? null;
        if ($account === null) {
            return 'Pilih rekening pembayaran yang terdaftar sebelum memproses voucher.';
        }
        $accountCurrency = (string) ($account['currency'] ?? '');
        if (!in_array($accountCurrency, ['IDR', 'USD'], true)) {
            return 'Mata uang rekening belum diatur pada Master Bank Account. Pembayaran diblokir.';
        }
        if (!in_array($currency, ['IDR', 'USD'], true) || $accountCurrency !== $currency) {
            return "Mata uang rekening ({$accountCurrency}) harus sama dengan mata uang voucher ({$currency}). Pembayaran diblokir.";
        }
    }
    return null;
}

function paymentBatchCorrectionTargets(
    array $batch,
    array $vouchers,
    array $users,
    ?array $requestedTargets = null,
    bool $useAccountingSigner = false,
): ?array
{
    if ($useAccountingSigner) {
        $signerName = trim((string) ($batch['accountingSignerName'] ?? ''));
        $signerUserId = trim((string) ($batch['accountingSignerUserId'] ?? ''));
        if (!is_array($requestedTargets) || count($requestedTargets) !== 1 || $signerName === '') return null;
        $requestedTarget = array_values($requestedTargets)[0];
        if (!is_array($requestedTarget)) return null;
        $userId = trim((string) ($requestedTarget['userId'] ?? ''));
        $user = $users[$userId] ?? null;
        $role = trim((string) ($requestedTarget['role'] ?? ''));
        $name = trim((string) ($requestedTarget['name'] ?? ''));
        if ($userId === '' || ($signerUserId !== '' && $userId !== $signerUserId)
            || $role !== 'DIRECTOR' || $name !== $signerName
            || $user === null || ($user['status'] ?? '') !== 'ACTIVE'
            || ($user['role'] ?? '') !== 'DIRECTOR'
            || trim((string) ($user['name'] ?? '')) !== $signerName) {
            return null;
        }
        return [['userId' => $userId, 'role' => 'DIRECTOR', 'name' => $name]];
    }

    $targets = [];
    foreach ($batch['allocations'] ?? [] as $allocation) {
        $voucherId = (string) ($allocation['voucherId'] ?? '');
        $voucher = $vouchers[$voucherId] ?? null;
        if ($voucher === null) return null;
        $userId = trim((string) ($voucher['approvalTargetUserId'] ?? ''));
        $role = trim((string) ($voucher['approvalTargetRole'] ?? ''));
        $name = trim((string) ($voucher['approvalTargetName'] ?? ''));
        if ($userId === '' || !in_array($role, ['MANAGER_OPS', 'DIRECTOR'], true) || $name === '') return null;
        $user = $users[$userId] ?? null;
        if ($user === null || ($user['status'] ?? '') !== 'ACTIVE'
            || ($user['role'] ?? '') !== $role || trim((string) ($user['name'] ?? '')) !== $name) {
            return null;
        }
        $targets[$userId] = ['userId' => $userId, 'role' => $role, 'name' => $name];
    }
    ksort($targets, SORT_STRING);
    return $targets ? array_values($targets) : null;
}

function validPaymentBatchCorrectionDate(mixed $value): bool
{
    if (!is_string($value) || !preg_match('/^(\d{4})-(\d{2})-(\d{2})$/', $value, $parts)) return false;
    return checkdate((int) $parts[2], (int) $parts[3], (int) $parts[1]);
}

function paymentBatchChargeAccountingJournalExists(string $batchId): bool
{
    $columns = tableColumns(db(), 'accounting_journals');
    if ($columns === null || !in_array('source_type', $columns, true) || !in_array('source_key', $columns, true)) return false;
    $statement = db()->prepare(
        "SELECT 1 FROM accounting_journals WHERE source_type = 'PAYABLE' AND source_key = :source_key LIMIT 1"
    );
    $statement->execute(['source_key' => 'PAYMENT-BATCH:' . $batchId . ':BANK-CHARGE']);
    return (bool) $statement->fetchColumn();
}

function paymentBatchCorrectionPrintDate(array $corrections, string $fallback): string
{
    $latest = null;
    foreach ($corrections as $correction) {
        if (($correction['status'] ?? '') !== 'APPROVED' || empty($correction['correctedPrintDate'])) continue;
        if ($latest === null || (string) ($correction['requestedAt'] ?? '') > (string) ($latest['requestedAt'] ?? '')) {
            $latest = $correction;
        }
    }
    return (string) ($latest['correctedPrintDate'] ?? $fallback);
}

function validatePaymentBatchCorrections(array $newState, array $oldState, array $actor): ?string
{
    $oldBatches = [];
    foreach ($oldState['paymentBatches'] ?? [] as $batch) {
        if (isset($batch['id'])) $oldBatches[(string) $batch['id']] = $batch;
    }
    $vouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $vouchers[(string) $voucher['id']] = $voucher;
    }
    $users = [];
    foreach ($oldState['users'] ?? [] as $user) {
        if (isset($user['id'])) $users[(string) $user['id']] = $user;
    }
    $knownCorrectionIds = [];
    foreach ($oldBatches as $batch) {
        foreach ($batch['correctionRequests'] ?? [] as $correction) {
            $knownCorrectionIds[(string) ($correction['id'] ?? '')] = true;
        }
    }
    $correctionChanges = 0;

    foreach ($newState['paymentBatches'] ?? [] as $batch) {
        $batchId = (string) ($batch['id'] ?? '');
        $oldBatch = $oldBatches[$batchId] ?? null;
        $oldRequests = is_array($oldBatch['correctionRequests'] ?? null) ? $oldBatch['correctionRequests'] : [];
        $newRequests = $batch['correctionRequests'] ?? [];
        if (!is_array($newRequests)) return 'Riwayat koreksi Payment Batch tidak valid.';
        if ($oldBatch === null) {
            if ($newRequests) return 'Koreksi hanya dapat diajukan pada Payment Batch yang sudah tersimpan.';
            continue;
        }
        if (sameJsonValue($oldRequests, $newRequests)) continue;
        $correctionChanges++;
        if ($correctionChanges > 1) return 'Proses satu permintaan atau keputusan koreksi pada satu waktu.';
        $batchColumns = tableColumns(db(), 'payment_batches') ?? [];
        if (!in_array('correction_requests', $batchColumns, true)
            || !in_array('bank_charge_exchange_rate_usd_to_idr', $batchColumns, true)) {
            return 'Terapkan migration koreksi Payment Batch dan bank charge exchange rate sebelum menggunakan koreksi.';
        }
        if (count($newRequests) < count($oldRequests)) return 'Riwayat koreksi Payment Batch tidak dapat dihapus.';

        $isNewRequest = count($newRequests) === count($oldRequests) + 1
            && ($actor['role'] ?? '') === 'FINANCE';
        if ($isNewRequest) {
            foreach ($oldRequests as $index => $oldCorrection) {
                if (!isset($newRequests[$index]) || !sameJsonValue($oldCorrection, $newRequests[$index])) {
                    return 'Riwayat koreksi Payment Batch yang sudah tersimpan tidak dapat diubah.';
                }
            }
            foreach ($oldRequests as $existingCorrection) {
                if (($existingCorrection['status'] ?? '') === 'PENDING') {
                    return 'Selesaikan atau tunggu keputusan koreksi sebelumnya sebelum mengajukan koreksi baru.';
                }
            }
            $correction = $newRequests[array_key_last($newRequests)];
            $correctionId = trim((string) ($correction['id'] ?? ''));
            $reason = trim((string) ($correction['reason'] ?? ''));
            $requesterId = trim((string) ($correction['requestedByUserId'] ?? ''));
            $requesterName = trim((string) ($correction['requestedBy'] ?? ''));
            $requestedAt = trim((string) ($correction['requestedAt'] ?? ''));
            if ($correctionId === '' || isset($knownCorrectionIds[$correctionId])) return 'ID koreksi Payment Batch tidak valid atau sudah digunakan.';
            $knownCorrectionIds[$correctionId] = true;
            $correctedPrintDate = trim((string) ($correction['correctedPrintDate'] ?? ''));
            if ($correctedPrintDate !== '' && !validPaymentBatchCorrectionDate($correctedPrintDate)) {
                return 'Tanggal koreksi dokumen tidak valid.';
            }
            if ($correctedPrintDate !== ''
                && $correctedPrintDate === paymentBatchCorrectionPrintDate($oldRequests, (string) ($oldBatch['paymentDate'] ?? ''))) {
                $correctedPrintDate = '';
            }
            $hasBankChargeCorrection = array_key_exists('correctedBankCharge', $correction);
            $correctedBankCharge = $hasBankChargeCorrection ? $correction['correctedBankCharge'] : null;
            $currentBankCharge = round((float) ($oldBatch['bankCharge'] ?? 0), 2);
            $currentBankChargeRate = (float) ($oldBatch['bankChargeExchangeRateUSDToIDR'] ?? 0);
            $correctedBankChargeRate = (float) ($correction['bankChargeExchangeRateUSDToIDR'] ?? 0);
            if ($hasBankChargeCorrection) {
                if (!is_numeric($correctedBankCharge) || !is_finite((float) $correctedBankCharge) || (float) $correctedBankCharge < 0
                    || round((float) $correctedBankCharge, 2) !== (float) $correctedBankCharge) {
                    return 'Bank Charge koreksi harus berupa angka nol atau lebih, maksimal dua desimal.';
                }
                if (!is_numeric($correction['bankChargeExchangeRateUSDToIDR'] ?? null)
                    || !is_finite($correctedBankChargeRate) || $correctedBankChargeRate <= 0) {
                    return 'Kurs pembukuan untuk Bank Charge harus valid dan lebih besar dari nol.';
                }
                if (($oldBatch['currency'] ?? '') !== 'USD' && $correctedBankChargeRate !== 1.0) {
                    return 'Kurs Bank Charge IDR harus bernilai 1.';
                }
                $chargeChanged = round((float) $correctedBankCharge, 2) !== $currentBankCharge
                    || $correctedBankChargeRate !== $currentBankChargeRate;
                if (!$chargeChanged) return 'Bank Charge atau kurs koreksi harus berbeda dari nilai batch saat ini.';
                if (paymentBatchChargeAccountingJournalExists($batchId)) {
                    return 'Bank Charge batch ini sudah memiliki draft atau jurnal Accounting. Selesaikan koreksi jurnal di Accounting sebelum mengajukan koreksi batch.';
                }
            }
            if ($correctedPrintDate === '' && !$hasBankChargeCorrection) {
                return 'Permintaan koreksi harus memuat tanggal cetak dan/atau Bank Charge.';
            }
            if ($reason === '' || strlen($reason) > 1000) return 'Alasan koreksi wajib diisi dan maksimal 1000 karakter.';
            if ($requesterId === '' || $requesterId !== (string) ($actor['id'] ?? '')
                || $requesterName !== trim((string) ($actor['name'] ?? ''))
                || $requestedAt === '' || strtotime($requestedAt) === false
                || ($correction['status'] ?? '') !== 'PENDING'
                || !empty($correction['decisions']) || !empty($correction['resolvedAt'])) {
                return 'Identitas pengaju atau status permintaan koreksi tidak valid.';
            }
            if (round((float) ($batch['bankCharge'] ?? 0), 2) !== $currentBankCharge
                || (float) ($batch['bankChargeExchangeRateUSDToIDR'] ?? 0) !== $currentBankChargeRate) {
                return 'Bank Charge hanya dapat berubah setelah seluruh pejabat menyetujui koreksi.';
            }
            $actorBranchId = branchIdKey((string) ($actor['branch_id'] ?? ''));
            $batchBranchId = branchIdKey((string) ($oldBatch['branchId'] ?? ''));
            $sameBranch = $actorBranchId !== '' && $batchBranchId !== ''
                ? $actorBranchId === $batchBranchId
                : branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''))
                    === branchNameKey((string) ($oldBatch['branchName'] ?? ''));
            if (!$sameBranch && !isJktFinanceActor($actor)) {
                return 'Finance hanya dapat mengajukan koreksi untuk Payment Batch branch sendiri.';
            }
            foreach ($oldBatch['allocations'] ?? [] as $allocation) {
                $voucher = $vouchers[(string) ($allocation['voucherId'] ?? '')] ?? null;
                if ($voucher === null || ($voucher['status'] ?? '') !== 'PAID'
                    || (string) ($voucher['paymentBatchId'] ?? '') !== $batchId) {
                    return 'Koreksi hanya tersedia untuk batch yang seluruh vouchernya tetap berstatus PAID.';
                }
            }
            $targets = paymentBatchCorrectionTargets(
                $oldBatch,
                $vouchers,
                $users,
                is_array($correction['requiredApprovers'] ?? null) ? $correction['requiredApprovers'] : null,
                ($correction['approvalPolicy'] ?? '') === 'ACCOUNTING_SIGNER',
            );
            if ($targets === null || !sameJsonValue($targets, $correction['requiredApprovers'] ?? null)) {
                return ($correction['approvalPolicy'] ?? '') === 'ACCOUNTING_SIGNER'
                    ? 'Approval koreksi harus ditujukan kepada Direktur pembukuan yang dipilih Finance pada batch.'
                    : 'Pejabat approval koreksi harus sesuai dengan approver yang ditunjuk pada setiap voucher.';
            }
            continue;
        }

        if (count($newRequests) !== count($oldRequests)
            || !in_array(($actor['role'] ?? ''), ['MANAGER_OPS', 'DIRECTOR'], true)) {
            return 'Perubahan koreksi hanya dapat berupa permintaan Finance baru atau keputusan approver yang ditunjuk.';
        }
        $changedIndex = null;
        foreach ($oldRequests as $index => $oldCorrection) {
            if (!sameJsonValue($oldCorrection, $newRequests[$index])) {
                if ($changedIndex !== null) return 'Satu permintaan koreksi diproses pada satu waktu.';
                $changedIndex = $index;
            }
        }
        if ($changedIndex === null) return 'Perubahan koreksi tidak valid.';
        $oldCorrection = $oldRequests[$changedIndex];
        $correction = $newRequests[$changedIndex];
        if (($oldCorrection['status'] ?? '') !== 'PENDING'
            || ($correction['id'] ?? '') !== ($oldCorrection['id'] ?? '')) {
            return 'Koreksi ini tidak lagi menunggu approval.';
        }
        $targets = paymentBatchCorrectionTargets(
            $oldBatch,
            $vouchers,
            $users,
            is_array($oldCorrection['requiredApprovers'] ?? null) ? $oldCorrection['requiredApprovers'] : null,
            ($oldCorrection['approvalPolicy'] ?? '') === 'ACCOUNTING_SIGNER',
        );
        if ($targets === null || !sameJsonValue($targets, $oldCorrection['requiredApprovers'] ?? null)) {
            return ($oldCorrection['approvalPolicy'] ?? '') === 'ACCOUNTING_SIGNER'
                ? 'Daftar approver koreksi tidak sesuai dengan pejabat pembukuan batch.'
                : 'Daftar pejabat approval koreksi tidak sesuai dengan voucher batch.';
        }
        $oldDecisions = $oldCorrection['decisions'] ?? [];
        $newDecisions = $correction['decisions'] ?? [];
        if (!is_array($oldDecisions) || !is_array($newDecisions)
            || count($newDecisions) !== count($oldDecisions) + 1) {
            return 'Keputusan approval koreksi tidak valid.';
        }
        foreach ($oldDecisions as $index => $oldDecision) {
            if (!isset($newDecisions[$index]) || !sameJsonValue($oldDecision, $newDecisions[$index])) {
                return 'Keputusan approval koreksi yang sudah dicatat tidak dapat diubah.';
            }
        }
        $decision = $newDecisions[array_key_last($newDecisions)];
        $target = null;
        foreach ($targets as $candidate) {
            if ($candidate['userId'] === (string) ($actor['id'] ?? '')
                && $candidate['role'] === (string) ($actor['role'] ?? '')) {
                $target = $candidate;
                break;
            }
        }
        foreach ($oldDecisions as $oldDecision) {
            if (($oldDecision['userId'] ?? '') === (string) ($actor['id'] ?? '')) {
                return 'Pejabat ini sudah memberikan keputusan untuk koreksi tersebut.';
            }
        }
        $decisionType = (string) ($decision['decision'] ?? '');
        $note = trim((string) ($decision['note'] ?? ''));
        $decidedAt = trim((string) ($decision['decidedAt'] ?? ''));
        if ($target === null || ($decision['userId'] ?? '') !== $target['userId']
            || ($decision['role'] ?? '') !== $target['role'] || ($decision['name'] ?? '') !== $target['name']
            || !in_array($decisionType, ['APPROVED', 'REJECTED'], true)
            || ($decisionType === 'REJECTED' && ($note === '' || strlen($note) > 1000))
            || $decidedAt === '' || strtotime($decidedAt) === false) {
            return 'Keputusan koreksi hanya dapat diberikan pejabat yang ditunjuk, dengan alasan penolakan jika ditolak.';
        }
        $oldStatic = $oldCorrection;
        $newStatic = $correction;
        foreach (['decisions', 'status', 'resolvedAt'] as $field) {
            unset($oldStatic[$field], $newStatic[$field]);
        }
        if (!sameJsonValue($oldStatic, $newStatic)) return 'Pejabat approval hanya dapat menambahkan keputusan pada permintaan koreksi.';

        $expectedStatus = 'PENDING';
        $isRejected = $decisionType === 'REJECTED';
        foreach ($newDecisions as $entry) {
            if (($entry['decision'] ?? '') === 'REJECTED') $isRejected = true;
        }
        if ($isRejected) {
            $expectedStatus = 'REJECTED';
        } elseif (count($newDecisions) === count($targets)) {
            $expectedStatus = 'APPROVED';
            foreach ($newDecisions as $entry) {
                if (($entry['decision'] ?? '') !== 'APPROVED') $expectedStatus = 'PENDING';
            }
        }
        if (($correction['status'] ?? '') !== $expectedStatus) {
            return 'Status koreksi tidak sesuai dengan seluruh keputusan pejabat approver.';
        }
        $correctedBankCharge = $correction['correctedBankCharge'] ?? null;
        $oldBankCharge = round((float) ($oldBatch['bankCharge'] ?? 0), 2);
        $incomingBankCharge = round((float) ($batch['bankCharge'] ?? 0), 2);
        $oldBankChargeRate = (float) ($oldBatch['bankChargeExchangeRateUSDToIDR'] ?? 0);
        $incomingBankChargeRate = (float) ($batch['bankChargeExchangeRateUSDToIDR'] ?? 0);
        if ($expectedStatus === 'APPROVED' && $correctedBankCharge !== null) {
            if ($incomingBankCharge !== round((float) $correctedBankCharge, 2)
                || $incomingBankChargeRate !== (float) ($correction['bankChargeExchangeRateUSDToIDR'] ?? 0)) {
                return 'Bank Charge batch harus sama dengan nilai yang disetujui seluruh pejabat.';
            }
            if (paymentBatchChargeAccountingJournalExists($batchId)) {
                return 'Bank Charge sudah memiliki draft atau jurnal Accounting. Selesaikan koreksi jurnal di Accounting terlebih dahulu.';
            }
        } elseif ($incomingBankCharge !== $oldBankCharge || $incomingBankChargeRate !== $oldBankChargeRate) {
            return 'Bank Charge hanya dapat berubah setelah seluruh pejabat menyetujui koreksi.';
        }
        $resolvedAt = trim((string) ($correction['resolvedAt'] ?? ''));
        if ($expectedStatus === 'PENDING' ? $resolvedAt !== '' : ($resolvedAt === '' || strtotime($resolvedAt) === false)) {
            return 'Waktu penyelesaian koreksi tidak valid.';
        }
    }
    return null;
}

function validatePaymentBatches(array $newState, array $oldState, array $actor): ?string
{
    $oldBatches = [];
    foreach ($oldState['paymentBatches'] ?? [] as $batch) {
        if (isset($batch['id'])) $oldBatches[(string) $batch['id']] = $batch;
    }
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    $newVouchers = [];
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $newVouchers[(string) $voucher['id']] = $voucher;
    }
    $accounts = [];
    foreach ($newState['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $accounts[(string) $account['id']] = $account;
    }
    $alreadyBatched = [];
    $usedBatchNumbers = [];
    $usedVoucherNumbers = [];
    foreach ($oldBatches as $batch) {
        $usedBatchNumbers[(string) ($batch['batchNumber'] ?? '')] = true;
        foreach ($batch['allocations'] ?? [] as $allocation) {
            $alreadyBatched[(string) ($allocation['voucherId'] ?? '')] = true;
        }
    }
    foreach (array_merge($oldState['paymentVouchers'] ?? [], $newState['paymentVouchers'] ?? []) as $voucher) {
        $voucherNumber = trim((string) ($voucher['voucherNumber'] ?? ''));
        if ($voucherNumber !== '') $usedVoucherNumbers[$voucherNumber] = true;
        foreach (is_array($voucher['paymentHistory'] ?? null) ? $voucher['paymentHistory'] : [] as $payment) {
            $paymentNumber = trim((string) ($payment['voucherNumber'] ?? ''));
            if ($paymentNumber !== '') $usedVoucherNumbers[$paymentNumber] = true;
        }
    }
    $newBatchVoucherIds = [];
    $seenBatchIds = [];
    foreach ($newState['paymentBatches'] ?? [] as $batch) {
        $id = trim((string) ($batch['id'] ?? ''));
        $batchNumber = trim((string) ($batch['batchNumber'] ?? ''));
        if ($id === '' || $batchNumber === '') return 'Payment Batch tidak memiliki ID atau referensi yang valid.';
        if (isset($seenBatchIds[$id])) return 'ID Payment Batch tidak boleh digunakan lebih dari satu kali.';
        $seenBatchIds[$id] = true;
        if (isset($oldBatches[$id])) {
            $storedBatch = $oldBatches[$id];
            $incomingBatch = $batch;
            $oldCorrections = $storedBatch['correctionRequests'] ?? [];
            $newCorrections = $incomingBatch['correctionRequests'] ?? [];
            $approvedChargeCorrection = false;
            foreach ($newCorrections as $correction) {
                if (($correction['status'] ?? '') !== 'APPROVED' || !array_key_exists('correctedBankCharge', $correction)) continue;
                foreach ($oldCorrections as $oldCorrection) {
                    if (($oldCorrection['id'] ?? '') === ($correction['id'] ?? '')
                        && ($oldCorrection['status'] ?? '') === 'PENDING') {
                        $approvedChargeCorrection = true;
                        break 2;
                    }
                }
            }
            unset($storedBatch['correctionRequests'], $incomingBatch['correctionRequests']);
            if ($approvedChargeCorrection) {
                unset($storedBatch['bankCharge'], $incomingBatch['bankCharge']);
                unset($storedBatch['bankChargeExchangeRateUSDToIDR'], $incomingBatch['bankChargeExchangeRateUSDToIDR']);
            }
            if (!sameJsonValue($storedBatch, $incomingBatch)) return 'Data transaksi Payment Batch tidak dapat diubah setelah pembayaran; ajukan koreksi yang disetujui.';
            continue;
        }
        if (!empty($batch['correctionRequests'])) return 'Koreksi tidak dapat ditambahkan saat membuat Payment Batch.';
        if (($actor['role'] ?? '') !== 'FINANCE') return 'Hanya Finance yang dapat membuat Payment Batch.';
        if (isset($usedBatchNumbers[$batchNumber])) return 'Referensi Payment Batch tidak boleh digunakan lebih dari satu kali.';
        if (!preg_match('/^PV[A-Z0-9]+-\d+-\d{4}$/', $batchNumber)) return 'Payment Batch harus menggunakan satu nomor PV yang valid.';
        if (isset($usedVoucherNumbers[$batchNumber])) return 'Nomor PV sudah digunakan pada transaksi lain.';
        $usedBatchNumbers[$batchNumber] = true;
        $branchName = trim((string) ($batch['branchName'] ?? ''));
        $branchId = branchIdKey((string) ($batch['branchId'] ?? ''));
        $actorBranch = branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''));
        $actorBranchId = branchIdKey((string) ($actor['branch_id'] ?? ''));
        if ($branchName === '' || $branchId === '' || $branchId !== $actorBranchId
            || branchNameKey($branchName) !== $actorBranch
            || (string) ($batch['createdByUserId'] ?? '') !== (string) ($actor['id'] ?? '')
            || trim((string) ($batch['paidBy'] ?? '')) !== trim((string) ($actor['name'] ?? ''))) {
            return 'Payment Batch harus mencatat Finance aktif dan branch rekening sumber.';
        }
        if (!in_array(($batch['currency'] ?? ''), ['IDR', 'USD'], true)) return 'Mata uang Payment Batch tidak valid.';
        $bankCharge = $batch['bankCharge'] ?? 0;
        if (!is_numeric($bankCharge) || !is_finite((float) $bankCharge) || (float) $bankCharge < 0) {
            return 'Bank Charge Payment Batch harus berupa angka nol atau lebih.';
        }
        $bankChargeExchangeRateValue = $batch['bankChargeExchangeRateUSDToIDR'] ?? 0;
        $bankChargeExchangeRate = is_numeric($bankChargeExchangeRateValue) ? (float) $bankChargeExchangeRateValue : NAN;
        if (!is_finite($bankChargeExchangeRate) || $bankChargeExchangeRate < 0) {
            return 'Kurs Bank Charge Payment Batch tidak valid.';
        }
        if (($batch['currency'] ?? '') === 'USD' && (float) $bankCharge > 0
            && (!is_finite($bankChargeExchangeRate) || $bankChargeExchangeRate <= 0)) {
            return 'Kurs USD/IDR wajib tersedia untuk Bank Charge Payment Batch bermata uang USD.';
        }
        $accountId = trim((string) ($batch['paidFromBankAccountId'] ?? ''));
        $account = $accounts[$accountId] ?? null;
        if ($account === null || ($account['currency'] ?? '') !== $batch['currency']) {
            return 'Pilih rekening sumber dengan mata uang yang sama dengan Payment Batch.';
        }
        $accountBranchId = branchIdKey((string) ($account['branchId'] ?? ''));
        $accountBranch = branchNameKey((string) ($account['branchName'] ?? ''));
        if (($accountBranchId !== '' && $accountBranchId !== $actorBranchId)
            || ($accountBranchId === '' && $accountBranch !== $actorBranch)) {
            return 'Rekening sumber Payment Batch harus dimiliki branch Finance yang sedang login.';
        }
        if (($batch['sourceBankName'] ?? '') !== ($account['bankName'] ?? '')
            || ($batch['sourceAccountName'] ?? '') !== ($account['accountName'] ?? '')
            || ($batch['sourceAccountNumber'] ?? '') !== ($account['accountNumber'] ?? '')) {
            return 'Snapshot rekening sumber Payment Batch tidak sesuai dengan master rekening.';
        }
        $signerName = trim((string) ($batch['accountingSignerName'] ?? ''));
        $activeDirector = false;
        foreach ($oldState['users'] ?? [] as $user) {
            if (($user['role'] ?? '') === 'DIRECTOR' && ($user['status'] ?? '') === 'ACTIVE'
                && ($user['name'] ?? '') === $signerName) {
                $activeDirector = true;
                break;
            }
        }
        if (!$activeDirector) return 'Pilih pejabat Direktur aktif untuk Payment Batch.';
        $proofDataUrl = $batch['paymentProofDataUrl'] ?? null;
        if (($proofDataUrl !== null && !is_string($proofDataUrl)) || !validPaymentProofDataUrl($proofDataUrl)) {
            return 'Bukti transfer Payment Batch harus berupa JPG, PNG, atau PDF maksimal 1 MB.';
        }
        if (strlen((string) ($batch['bankTransferReference'] ?? '')) > 150) return 'Referensi transfer maksimal 150 karakter.';
        $allocations = $batch['allocations'] ?? null;
        if (!is_array($allocations) || count($allocations) < 1) return 'Payment Batch harus memuat sedikitnya satu voucher.';
        $paymentDate = (string) ($batch['paymentDate'] ?? '');
        $dateParts = explode('-', $paymentDate);
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $paymentDate)
            || count($dateParts) !== 3
            || !checkdate((int) $dateParts[1], (int) $dateParts[2], (int) $dateParts[0])
            || substr((string) ($batch['paidAt'] ?? ''), 0, 10) !== $paymentDate) {
            return 'Tanggal Payment Batch tidak valid.';
        }
        $batchTotalCents = 0;
        $firstVoucher = null;
        foreach ($allocations as $allocation) {
            if (!is_array($allocation) || !is_array($allocation['jobNumbers'] ?? null)) {
                return 'Rincian alokasi Payment Batch tidak valid.';
            }
            $voucherId = trim((string) ($allocation['voucherId'] ?? ''));
            if ($voucherId === '' || isset($newBatchVoucherIds[$voucherId]) || isset($alreadyBatched[$voucherId])) {
                return 'Voucher tidak valid atau sudah pernah dimasukkan ke Payment Batch.';
            }
            $newBatchVoucherIds[$voucherId] = true;
            $oldVoucher = $oldVouchers[$voucherId] ?? null;
            $voucher = $newVouchers[$voucherId] ?? null;
            if ($oldVoucher === null || $voucher === null || ($oldVoucher['status'] ?? '') !== 'APPROVED'
                || ($voucher['status'] ?? '') !== 'PAID') {
                return 'Payment Batch hanya dapat membayar voucher yang disetujui dan belum dibayar.';
            }
            if (trim((string) ($oldVoucher['voucherNumber'] ?? '')) !== trim((string) ($voucher['voucherNumber'] ?? ''))) {
                return 'Nomor PV dialokasikan satu kali untuk Payment Batch, bukan per voucher.';
            }
            if (($allocation['requestNumber'] ?? '') !== ($oldVoucher['requestNumber'] ?? '')
                || ($allocation['branchName'] ?? '') !== ($oldVoucher['branchName'] ?? '')
                || branchIdKey((string) ($allocation['branchId'] ?? '')) !== branchIdKey((string) ($oldVoucher['branchId'] ?? ''))
                || ($allocation['voucherNumber'] ?? '') !== ($voucher['voucherNumber'] ?? '')) {
                return 'Snapshot alokasi Payment Batch tidak sesuai dengan data voucher.';
            }
            $voucherItems = $oldVoucher['items'] ?? [];
            if (!is_array($voucherItems)) return 'Rincian item voucher tidak valid.';
            $jobNumbers = array_values(array_unique(array_filter(array_map(
                static fn ($item): string => is_array($item) ? trim((string) ($item['jobNumber'] ?? '')) : '',
                $voucherItems,
            ))));
            $allocationJobNumbers = array_values(array_unique(array_filter(array_map(
                static fn ($value): string => trim((string) $value),
                $allocation['jobNumbers'] ?? [],
            ))));
            sort($jobNumbers);
            sort($allocationJobNumbers);
            if ($jobNumbers !== $allocationJobNumbers) return 'Alokasi Job pada Payment Batch tidak sesuai dengan voucher.';
            $amountCents = (int) round((float) ($oldVoucher['totalPaidAmount'] ?? 0) * 100);
            if ($amountCents <= 0 || (int) round((float) ($allocation['amount'] ?? 0) * 100) !== $amountCents) {
                return 'Nominal alokasi Payment Batch harus melunasi seluruh nilai voucher.';
            }
            $batchTotalCents += $amountCents;
            if ($firstVoucher === null) {
                $firstVoucher = $oldVoucher;
            } elseif (strtolower(trim((string) ($firstVoucher['vendorName'] ?? ''))) !== strtolower(trim((string) ($oldVoucher['vendorName'] ?? '')))
                || (!empty($firstVoucher['vendorPartnerId']) && !empty($oldVoucher['vendorPartnerId'])
                    && (string) $firstVoucher['vendorPartnerId'] !== (string) $oldVoucher['vendorPartnerId'])
                || strtolower(trim((string) ($firstVoucher['paidTo'] ?? ''))) !== strtolower(trim((string) ($oldVoucher['paidTo'] ?? '')))
                || strtolower(trim((string) ($firstVoucher['bankName'] ?? ''))) !== strtolower(trim((string) ($oldVoucher['bankName'] ?? '')))
                || preg_replace('/\s+/', '', (string) ($firstVoucher['accountNumber'] ?? '')) !== preg_replace('/\s+/', '', (string) ($oldVoucher['accountNumber'] ?? ''))
                || ($firstVoucher['currency'] ?? 'IDR') !== ($oldVoucher['currency'] ?? 'IDR')) {
                return 'Voucher dalam satu Payment Batch harus memiliki vendor, rekening tujuan, dan mata uang yang sama.';
            }
            if (($oldVoucher['currency'] ?? 'IDR') !== $batch['currency']) return 'Mata uang voucher tidak sesuai dengan Payment Batch.';
            $voucherBranchId = branchIdKey((string) ($oldVoucher['branchId'] ?? ''));
            $voucherBranch = branchNameKey((string) ($oldVoucher['branchName'] ?? ''));
            if (!isJktFinanceActor($actor)
                && (($voucherBranchId !== '' && $voucherBranchId !== $actorBranchId)
                    || ($voucherBranchId === '' && $voucherBranch !== $actorBranch))) {
                return 'Finance hanya dapat membuat batch untuk voucher dari branch sendiri.';
            }
            $history = $voucher['paymentHistory'] ?? [];
            $payment = is_array($history) && $history ? $history[array_key_last($history)] : null;
            if (($voucher['paidBy'] ?? '') !== ($actor['name'] ?? '')
                || ($voucher['paidFromBankAccountId'] ?? '') !== $accountId
                || ($voucher['paymentBatchId'] ?? '') !== $id
                || ($voucher['paymentBatchNumber'] ?? '') !== $batchNumber
                || ($voucher['bankTransferReference'] ?? '') !== ($batch['bankTransferReference'] ?? '')
                || ($voucher['accountingSignerName'] ?? '') !== $signerName
                || ($voucher['paidAt'] ?? '') !== ($batch['paidAt'] ?? '')
                || substr((string) ($voucher['paidAt'] ?? ''), 0, 10) !== (string) $batch['paymentDate']
                || !is_array($payment)
                || ($payment['paymentBatchId'] ?? '') !== $id
                || ($payment['paymentBatchNumber'] ?? '') !== $batchNumber
                || ($payment['bankTransferReference'] ?? '') !== ($batch['bankTransferReference'] ?? '')
                || ($payment['paidFromBankAccountId'] ?? '') !== $accountId
                || ($payment['voucherNumber'] ?? '') !== ($voucher['voucherNumber'] ?? '')
                || ($payment['accountingSignerName'] ?? '') !== $signerName
                || ($payment['paidBy'] ?? '') !== ($actor['name'] ?? '')
                || ($payment['paidAt'] ?? '') !== ($batch['paidAt'] ?? '')
                || substr((string) ($payment['paidAt'] ?? ''), 0, 10) !== (string) $batch['paymentDate']
                || (int) round((float) ($payment['paymentTotalAmount'] ?? 0) * 100) !== $amountCents
                || (int) round((float) ($voucher['paymentTotalAmount'] ?? 0) * 100) !== $amountCents) {
                return 'Rincian pembayaran voucher tidak cocok dengan Payment Batch.';
            }
        }
        if ($firstVoucher === null
            || strtolower(trim((string) ($batch['vendorName'] ?? ''))) !== strtolower(trim((string) ($firstVoucher['vendorName'] ?? '')))
            || strtolower(trim((string) ($batch['paidTo'] ?? ''))) !== strtolower(trim((string) ($firstVoucher['paidTo'] ?? '')))
            || strtolower(trim((string) ($batch['bankName'] ?? ''))) !== strtolower(trim((string) ($firstVoucher['bankName'] ?? '')))
            || preg_replace('/\s+/', '', (string) ($batch['accountNumber'] ?? '')) !== preg_replace('/\s+/', '', (string) ($firstVoucher['accountNumber'] ?? ''))
            || (!empty($batch['vendorPartnerId']) && !empty($firstVoucher['vendorPartnerId'])
                && (string) $batch['vendorPartnerId'] !== (string) $firstVoucher['vendorPartnerId'])
            || (int) round((float) ($batch['totalAmount'] ?? 0) * 100) !== $batchTotalCents) {
            return 'Total atau rincian penerima Payment Batch tidak sesuai dengan voucher.';
        }
    }
    $newBatchIds = array_fill_keys(array_map(static fn (array $batch): string => (string) ($batch['id'] ?? ''), $newState['paymentBatches'] ?? []), true);
    foreach (array_keys($oldBatches) as $id) {
        if (!isset($newBatchIds[$id])) return 'Payment Batch yang sudah tersimpan tidak dapat dihapus.';
    }
    return null;
}

function validateBankAccountBranches(array $newState, array $oldState): ?string
{
    $oldAccounts = [];
    foreach ($oldState['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $oldAccounts[(string) $account['id']] = $account;
    }
    foreach ($newState['bankAccounts'] ?? [] as $account) {
        $id = trim((string) ($account['id'] ?? ''));
        $branch = trim((string) ($account['branchName'] ?? ''));
        $branchId = trim((string) ($account['branchId'] ?? ''));
        $oldBranch = trim((string) ($oldAccounts[$id]['branchName'] ?? ''));
        $oldBranchId = trim((string) ($oldAccounts[$id]['branchId'] ?? ''));
        if ($branch !== '' && strlen($branch) > 150) return 'Nama branch rekening maksimal 150 karakter.';
        if ((!isset($oldAccounts[$id]) && ($branch === '' || !validBranchSelection($branchId, $branch)))
            || ($branchId !== '' && !validBranchSelection($branchId, $branch))) {
            return 'Pilih branch kantor yang valid dari master branch.';
        }
        if ($oldBranch !== '' && branchNameKey($oldBranch) !== branchNameKey($branch)) {
            return 'Branch pemilik rekening tidak dapat diubah setelah ditetapkan.';
        }
        if ($oldBranchId !== '' && branchIdKey($oldBranchId) !== branchIdKey($branchId)) {
            return 'ID branch pemilik rekening tidak dapat diubah setelah ditetapkan.';
        }
    }
    return null;
}

function validateUserBranches(array $newState, array $oldState): ?string
{
    $oldUsers = [];
    foreach ($oldState['users'] ?? [] as $user) {
        if (isset($user['id'])) $oldUsers[(string) $user['id']] = $user;
    }
    foreach ($newState['users'] ?? [] as $user) {
        $id = (string) ($user['id'] ?? '');
        $branchCode = trim((string) ($user['branch'] ?? ''));
        $branchId = trim((string) ($user['branchId'] ?? ''));
        $oldUser = $oldUsers[$id] ?? null;
        $branchChanged = $oldUser === null
            || branchNameKey((string) ($oldUser['branch'] ?? '')) !== branchNameKey($branchCode)
            || branchIdKey((string) ($oldUser['branchId'] ?? '')) !== branchIdKey($branchId);
        if ($branchCode === '' && in_array(($user['role'] ?? ''), ['ADMIN', 'ACCOUNTING', 'DIRECTOR'], true)) continue;
        if ($branchId === '') $branchId = branchIdFromValue($branchCode) ?? '';
        if ($branchId !== '' && !validBranchSelection($branchId, $branchCode)) {
            return 'Pilih branch aktif yang valid dari master branch untuk user.';
        }
        if ($branchChanged && ($branchId === '' || $branchCode === '')) {
            return 'Setiap user baru atau perubahan branch wajib memilih branch dari master branch.';
        }
    }
    return null;
}

function validatePaymentVoucherBranches(array $newState, array $oldState, array $actor): ?string
{
    if (!in_array((string) ($actor['role'] ?? ''), ['FDA', 'FINANCE'], true)) {
        return null;
    }
    $oldVouchers = [];
    foreach ($oldState['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldVouchers[(string) $voucher['id']] = $voucher;
    }
    $accounts = [];
    foreach ($newState['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $accounts[(string) $account['id']] = $account;
    }
    $jobs = [];
    foreach ($newState['jobCalls'] ?? [] as $job) {
        if (isset($job['jobId'])) $jobs[(string) $job['jobId']] = $job;
    }
    $oldBatchIds = array_fill_keys(array_map(
        static fn (array $batch): string => (string) ($batch['id'] ?? ''),
        $oldState['paymentBatches'] ?? [],
    ), true);
    $newBatchVoucherIds = [];
    foreach ($newState['paymentBatches'] ?? [] as $batch) {
        if (isset($oldBatchIds[(string) ($batch['id'] ?? '')])) continue;
        foreach ($batch['allocations'] ?? [] as $allocation) {
            $voucherId = trim((string) ($allocation['voucherId'] ?? ''));
            if ($voucherId !== '') $newBatchVoucherIds[$voucherId] = true;
        }
    }
    $actorBranch = branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''));
    $actorBranchId = branchIdKey((string) ($actor['branch_id'] ?? ''));
    foreach ($newState['paymentVouchers'] ?? [] as $voucher) {
        $id = (string) ($voucher['id'] ?? '');
        $oldVoucher = $oldVouchers[$id] ?? null;
        $isBatchPayment = isset($newBatchVoucherIds[$id]);
        $branch = trim((string) ($voucher['branchName'] ?? ''));
        $branchId = trim((string) ($voucher['branchId'] ?? ''));
        $oldBranch = trim((string) ($oldVoucher['branchName'] ?? ''));
        $oldBranchId = trim((string) ($oldVoucher['branchId'] ?? ''));
        if ($oldVoucher === null) {
            if (!in_array(($actor['role'] ?? ''), ['FDA', 'FINANCE'], true)
                || $branch === ''
                || branchNameKey($branch) !== $actorBranch
                || $branchId === ''
                || branchIdKey($branchId) !== $actorBranchId
                || !validBranchSelection($branchId, $branch)) {
                return 'Payment request harus dibuat oleh user Finance/FDA pada branch pemiliknya.';
            }
        } elseif ($branch !== $oldBranch || ($oldBranchId !== '' && branchIdKey($branchId) !== branchIdKey($oldBranchId))) {
            return 'Branch payment request tidak dapat diubah setelah dibuat.';
        }

        $itemsChanged = $oldVoucher === null
            || !sameJsonValue($voucher['items'] ?? [], $oldVoucher['items'] ?? []);
        if (($voucher['jobInfo'] ?? '') === 'JOB_VESSEL' && $itemsChanged) {
            foreach ($voucher['items'] ?? [] as $item) {
                $jobNumber = trim((string) ($item['jobNumber'] ?? ''));
                $job = $jobs[$jobNumber] ?? null;
                if ($job === null) return 'Job vendor pada payment request tidak ditemukan.';
                $jobBranch = branchNameKey((string) ($job['inquiry']['createdByBranch'] ?? ''));
                $jobBranchId = branchIdKey((string) ($job['inquiry']['createdByBranchId'] ?? ''));
                $sameBranch = $branchId !== '' && $jobBranchId !== ''
                    ? branchIdKey($branchId) === $jobBranchId
                    : $branch !== '' && $jobBranch !== '' && branchNameKey($branch) === $jobBranch;
                if (!$sameBranch) return 'Pembayaran vendor harus menggunakan Job dari branch pemilik payment request.';
            }
        }

        if ($oldVoucher !== null && ($actor['role'] ?? '') !== 'ADMIN'
            && !(($actor['role'] ?? '') === 'DIRECTOR' && isPaymentVoucherApprovalOnlyChange($voucher, $oldVoucher))) {
            $changed = !sameJsonValue($voucher, $oldVoucher);
            if ($changed && ($branch === '' || $actorBranch === '' || branchNameKey($branch) !== $actorBranch
                || ($branchId !== '' && $actorBranchId !== '' && branchIdKey($branchId) !== $actorBranchId))
                && !($isBatchPayment && isJktFinanceActor($actor))) {
                return 'Payment request hanya dapat diproses oleh user pada branch pemiliknya.';
            }
        }

        $bankAccountId = trim((string) ($voucher['paidFromBankAccountId'] ?? ''));
        if ($bankAccountId !== '') {
            $accountBranch = trim((string) ($accounts[$bankAccountId]['branchName'] ?? ''));
            $accountBranchId = branchIdKey((string) ($accounts[$bankAccountId]['branchId'] ?? ''));
            $requiresBranchAssignment = $oldVoucher === null
                || (string) ($oldVoucher['paidFromBankAccountId'] ?? '') !== $bankAccountId;
            $batchSourceIsActorBranch = $accountBranch !== '' && branchNameKey($accountBranch) === $actorBranch
                && ($accountBranchId === '' || $actorBranchId === '' || $accountBranchId === $actorBranchId);
            if ($isBatchPayment && isJktFinanceActor($actor) && $batchSourceIsActorBranch) continue;
            if (($requiresBranchAssignment && ($accountBranch === '' || $branch === ''))
                || ($accountBranch !== '' && $branch !== '' && branchNameKey($accountBranch) !== branchNameKey($branch))) {
                return 'Rekening pembayaran harus berasal dari branch yang sama dengan payment request.';
            }
        }
    }
    return null;
}

function validateCashBalanceAdjustments(array $newState, array $oldState, array $actor): ?string
{
    $oldAdjustments = [];
    foreach ($oldState['cashBalanceAdjustments'] ?? [] as $adjustment) {
        if (isset($adjustment['id'])) $oldAdjustments[(string) $adjustment['id']] = $adjustment;
    }
    $newAdjustments = [];
    foreach ($newState['cashBalanceAdjustments'] ?? [] as $adjustment) {
        $id = trim((string) ($adjustment['id'] ?? ''));
        if ($id === '' || isset($newAdjustments[$id])) return 'Penyesuaian saldo kas harus memiliki ID unik.';
        $newAdjustments[$id] = $adjustment;
    }
    foreach ($oldAdjustments as $id => $oldAdjustment) {
        if (!isset($newAdjustments[$id])) return 'Riwayat penyesuaian saldo kas tidak dapat dihapus.';
        foreach (['bankAccountId', 'branchName', 'branchId', 'bankName', 'accountNumber', 'currency', 'amount', 'effectiveDate', 'reason', 'createdBy', 'createdAt'] as $field) {
            $newValue = (string) ($newAdjustments[$id][$field] ?? '');
            $oldValue = (string) ($oldAdjustment[$field] ?? '');
            $matches = $field === 'createdAt'
                ? strtotime($newValue) !== false && strtotime($newValue) === strtotime($oldValue)
                : $newValue === $oldValue;
            if (!$matches) {
                return 'Riwayat penyesuaian saldo kas tidak dapat diubah.';
            }
        }
    }
    $accounts = [];
    foreach ($newState['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $accounts[(string) $account['id']] = $account;
    }
    foreach ($newAdjustments as $adjustment) {
        $account = $accounts[(string) ($adjustment['bankAccountId'] ?? '')] ?? null;
        if ($account === null || ($account['currency'] ?? '') !== ($adjustment['currency'] ?? '')) {
            return 'Rekening dengan riwayat penyesuaian tidak dapat dihapus atau diganti currency-nya.';
        }
        $adjustmentBranch = trim((string) ($adjustment['branchName'] ?? ''));
        $adjustmentBranchId = branchIdKey((string) ($adjustment['branchId'] ?? ''));
        $accountBranch = trim((string) ($account['branchName'] ?? ''));
        $accountBranchId = branchIdKey((string) ($account['branchId'] ?? ''));
        if (($adjustmentBranch !== '' && $accountBranch !== '' && branchNameKey($adjustmentBranch) !== branchNameKey($accountBranch))
            || ($adjustmentBranchId !== '' && $accountBranchId !== '' && $adjustmentBranchId !== $accountBranchId)) {
            return 'Branch penyesuaian saldo harus sama dengan branch pemilik rekening.';
        }
    }
    foreach (array_diff_key($newAdjustments, $oldAdjustments) as $adjustment) {
        if (($actor['role'] ?? '') !== 'ADMIN') return 'Hanya Admin yang dapat menambahkan penyesuaian saldo kas.';
        $accountId = trim((string) ($adjustment['bankAccountId'] ?? ''));
        $account = $accounts[$accountId] ?? null;
        $currency = (string) ($adjustment['currency'] ?? '');
        $effectiveDate = (string) ($adjustment['effectiveDate'] ?? '');
        $dateParts = array_map('intval', explode('-', $effectiveDate));
        $validDate = preg_match('/^\d{4}-\d{2}-\d{2}$/', $effectiveDate) === 1
            && count($dateParts) === 3
            && checkdate($dateParts[1], $dateParts[2], $dateParts[0])
            && $effectiveDate >= '2026-10-22';
        $amount = $adjustment['amount'] ?? null;
        $reason = trim((string) ($adjustment['reason'] ?? ''));
        if ($account === null
            || trim((string) ($account['branchName'] ?? '')) === ''
            || branchNameKey((string) ($adjustment['branchName'] ?? '')) !== branchNameKey((string) ($account['branchName'] ?? ''))
            || branchIdKey((string) ($adjustment['branchId'] ?? '')) !== branchIdKey((string) ($account['branchId'] ?? ''))
            || !in_array($currency, ['IDR', 'USD'], true)
            || ($account['currency'] ?? '') !== $currency
            || (string) ($adjustment['bankName'] ?? '') !== (string) ($account['bankName'] ?? '')
            || (string) ($adjustment['accountNumber'] ?? '') !== (string) ($account['accountNumber'] ?? '')
            || !is_numeric($amount)
            || !is_finite((float) $amount)
            || (float) $amount === 0.0
            || !$validDate
            || $reason === ''
            || strlen($reason) > 2000
            || trim((string) ($adjustment['createdBy'] ?? '')) !== trim((string) ($actor['name'] ?? ''))
            || empty($adjustment['createdAt'])
            || strtotime((string) $adjustment['createdAt']) === false) {
            return 'Data penyesuaian saldo kas tidak valid. Periksa rekening, currency, nominal, tanggal, alasan, dan pembuat.';
        }
    }
    return null;
}

function describeJobUpdate(array $oldJob, array $newJob, string $role): string
{
    $sections = match ($role) {
        'SALES' => [
            'inquiry' => 'inquiry',
            'quotation' => 'quotation EPDA/FPDA',
            'vesselId' => 'data kapal',
            'vesselName' => 'data kapal',
            'portId' => 'data pelabuhan',
            'portName' => 'data pelabuhan',
            'eta' => 'jadwal ETA',
            'etd' => 'jadwal ETD',
            'purposeOfCall' => 'purpose of call',
            'status' => 'status job',
        ],
        'MANAGER_OPS' => [
            'managerApproval' => 'persetujuan Manager',
            'quotation' => 'quotation EPDA/FPDA',
            'fda' => 'status FDA',
        ],
        'FDA' => [
            'fda' => 'data dan approval FDA',
            'fdaItems' => 'item biaya FDA',
            'ap' => 'data hutang vendor',
            'ar' => 'data piutang',
            'principalReceipts' => 'penerimaan principal',
            'principalInvoice' => 'invoice principal',
        ],
        'FINANCE' => [
            'ap' => 'pembayaran vendor',
            'ar' => 'piutang',
            'principalReceipts' => 'penerimaan principal',
            'principalInvoice' => 'invoice principal',
            'closing' => 'closing vessel call',
        ],
        default => [],
    };
    $changed = [];
    foreach ($sections as $field => $label) {
        if (!sameJsonValue($oldJob[$field] ?? null, $newJob[$field] ?? null)) $changed[$label] = true;
    }
    $roleLabel = match ($role) {
        'SALES' => 'Sales',
        'MANAGER_OPS' => 'Manager Operations',
        'FDA' => 'FDA',
        'FINANCE' => 'Finance',
        default => $role,
    };
    return $roleLabel . ' memperbarui ' . ($changed ? implode(', ', array_keys($changed)) : 'data workflow') . '.';
}

function validAdvancePaymentReceipt(array $receipt, string $jobId): bool
{
    $receivedDate = (string) ($receipt['receivedDate'] ?? '');
    return ($receipt['paymentType'] ?? '') === 'ADVANCE_PAYMENT'
        && ($receipt['jobId'] ?? '') === $jobId
        && is_numeric($receipt['amount'] ?? null)
        && (float) $receipt['amount'] > 0
        && in_array($receipt['currency'] ?? '', ['IDR', 'USD'], true)
        && (($receipt['currency'] ?? '') !== 'USD'
            || (is_numeric($receipt['exchangeRateUSDToIDR'] ?? null) && is_finite((float) $receipt['exchangeRateUSDToIDR']) && (float) $receipt['exchangeRateUSDToIDR'] > 0))
        && preg_match('/^\d{4}-\d{2}-\d{2}$/', $receivedDate)
        && checkdate((int) substr($receivedDate, 5, 2), (int) substr($receivedDate, 8, 2), (int) substr($receivedDate, 0, 4))
        && trim((string) ($receipt['bankRemark'] ?? '')) !== '';
}

function validPrincipalReceiptRecord(array $receipt, string $jobId): bool
{
    $receivedDate = (string) ($receipt['receivedDate'] ?? '');
    $currency = (string) ($receipt['currency'] ?? '');
    $amount = $receipt['amount'] ?? null;
    $refundAmount = $receipt['refundAmount'] ?? 0;
    $refundStatus = (string) ($receipt['refundStatus'] ?? 'NONE');
    if (($receipt['jobId'] ?? '') !== $jobId
        || !in_array($receipt['paymentType'] ?? '', ['ADVANCE_PAYMENT', 'INVOICE'], true)
        || !is_numeric($amount) || !is_finite((float) $amount) || (float) $amount <= 0
        || !in_array($currency, ['IDR', 'USD'], true)
        || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $receivedDate)
        || !checkdate((int) substr($receivedDate, 5, 2), (int) substr($receivedDate, 8, 2), (int) substr($receivedDate, 0, 4))
        || trim((string) ($receipt['bankRemark'] ?? '')) === ''
        || !is_numeric($refundAmount) || !is_finite((float) $refundAmount) || (float) $refundAmount < 0
        || (float) $refundAmount > (float) $amount
        || !in_array($refundStatus, ['NONE', 'PENDING', 'PAID'], true)) return false;
    if ($currency === 'USD'
        && (!is_numeric($receipt['exchangeRateUSDToIDR'] ?? null)
            || !is_finite((float) $receipt['exchangeRateUSDToIDR'])
            || (float) $receipt['exchangeRateUSDToIDR'] <= 0)) return false;
    if ($refundStatus === 'NONE') return (float) $refundAmount === 0.0;
    if ((float) $refundAmount <= 0) return false;
    if ($currency === 'USD'
        && (!is_numeric($receipt['refundExchangeRateUSDToIDR'] ?? null)
            || !is_finite((float) $receipt['refundExchangeRateUSDToIDR'])
            || (float) $receipt['refundExchangeRateUSDToIDR'] <= 0)) return false;
    if ($refundStatus === 'PAID') {
        $refundDate = (string) ($receipt['refundDate'] ?? '');
        if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $refundDate)
            || !checkdate((int) substr($refundDate, 5, 2), (int) substr($refundDate, 8, 2), (int) substr($refundDate, 0, 4))
            || trim((string) ($receipt['refundBankReference'] ?? '')) === ''
            || strlen((string) ($receipt['refundBankReference'] ?? '')) > 150) return false;
    }
    return true;
}

function validReceiptBankAccountSnapshot(array $receipt, string $prefix, array $bankAccountsById, array $actor): bool
{
    $accountId = trim((string) ($receipt[$prefix . 'BankAccountId'] ?? ''));
    $account = $bankAccountsById[$accountId] ?? null;
    if (!$account) return false;
    $bankNameField = $prefix === 'received' ? 'receivedBankName' : 'refundBankName';
    $accountNameField = $prefix === 'received' ? 'receivedAccountName' : 'refundAccountName';
    $accountNumberField = $prefix === 'received' ? 'receivedAccountNumber' : 'refundAccountNumber';
    if ((string) ($receipt[$bankNameField] ?? '') !== (string) ($account['bankName'] ?? '')
        || (string) ($receipt[$accountNameField] ?? '') !== (string) ($account['accountName'] ?? '')
        || (string) ($receipt[$accountNumberField] ?? '') !== (string) ($account['accountNumber'] ?? '')) return false;
    $actorBranchId = (string) ($actor['branch_id'] ?? '');
    $accountBranchId = (string) ($account['branchId'] ?? '');
    if ($actorBranchId !== '' && $accountBranchId !== '') return $actorBranchId === $accountBranchId;
    return branchNameKey((string) ($account['branchName'] ?? '')) === branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''));
}

function validPaymentProofDataUrl(?string $dataUrl): bool
{
    if ($dataUrl === null || $dataUrl === '') return true;
    if (!preg_match('/^data:(image\/(?:jpeg|png)|application\/pdf);base64,([A-Za-z0-9+\/]+={0,2})$/', $dataUrl, $matches)) return false;
    $fileBytes = base64_decode($matches[2], true);
    if ($fileBytes === false || strlen($fileBytes) > 1024 * 1024) return false;
    $fileInfo = new finfo(FILEINFO_MIME_TYPE);
    if ($fileInfo->buffer($fileBytes) !== $matches[1]) return false;
    return $matches[1] !== 'application/pdf' || substr($fileBytes, 0, 5) === '%PDF-';
}

function validPaymentRequestAttachmentDataUrl(?string $dataUrl): bool
{
    if ($dataUrl === null || $dataUrl === '') return true;
    if (!preg_match('/^data:application\/pdf;base64,([A-Za-z0-9+\/]+={0,2})$/', $dataUrl, $matches)) return false;
    $fileBytes = base64_decode($matches[1], true);
    if ($fileBytes === false || strlen($fileBytes) > 1024 * 1024 || substr($fileBytes, 0, 5) !== '%PDF-') return false;
    return (new finfo(FILEINFO_MIME_TYPE))->buffer($fileBytes) === 'application/pdf';
}

function immutableReceiptFields(array $receipt): array
{
    unset($receipt['receivedDate'], $receipt['amount'], $receipt['bankRemark']);
    ksort($receipt);
    return $receipt;
}

function immutablePrincipalPaymentFields(array $receipt): array
{
    unset(
        $receipt['refundAmount'],
        $receipt['refundExchangeRateUSDToIDR'],
        $receipt['refundDate'],
        $receipt['refundBankReference'],
        $receipt['refundBankAccountId'],
        $receipt['refundBankName'],
        $receipt['refundAccountName'],
        $receipt['refundAccountNumber'],
        $receipt['refundStatus'],
    );
    ksort($receipt);
    return $receipt;
}

function normalizedMasterItem(string $key, array $item): array
{
    $nullableNumber = static function (array $value, string $field, int $precision): ?float {
        if (!array_key_exists($field, $value) || $value[$field] === null || $value[$field] === '') return null;
        return round((float) $value[$field], $precision);
    };

    if ($key === 'fixTariffs') {
        return [
            'id' => (string) ($item['id'] ?? ''),
            'portId' => (string) ($item['portId'] ?? ''),
            'portName' => (string) ($item['portName'] ?? ''),
            'serviceName' => (string) ($item['serviceName'] ?? ''),
            'costCategory' => $item['costCategory'] ?? null,
            'grtMin' => $nullableNumber($item, 'grtMin', 0),
            'grtMax' => $nullableNumber($item, 'grtMax', 0),
            'dwt' => $nullableNumber($item, 'dwt', 0),
            'calculationBasis' => (string) ($item['calculationBasis'] ?? ''),
            'tariffType' => $item['tariffType'] ?? null,
            'rateIDR' => $nullableNumber($item, 'rateIDR', 4),
            'rateUSD' => $nullableNumber($item, 'rateUSD', 4),
            'remarks' => (string) ($item['remarks'] ?? ''),
        ];
    }

    return [
        'id' => (string) ($item['id'] ?? ''),
        'portId' => empty($item['portId']) ? null : (string) $item['portId'],
        'portName' => (string) ($item['portName'] ?? ''),
        'code' => (string) ($item['code'] ?? ''),
        'category' => (string) ($item['category'] ?? ''),
        'name' => (string) ($item['name'] ?? ''),
        'rateIDR' => $nullableNumber($item, 'rateIDR', 4),
        'rateUSD' => $nullableNumber($item, 'rateUSD', 4),
        'calculationType' => $item['calculationType'] ?? null,
        'remarks' => (string) ($item['remarks'] ?? ''),
    ];
}

function applyNonAdminMasterData(array &$state, array $before, string $role): void
{
    foreach (['users', 'ports', 'zones'] as $key) {
        $state[$key] = $before[$key];
    }
    if ($role === 'SALES') {
        $state['paymentVouchers'] = $before['paymentVouchers'] ?? [];
        $state['paymentBatches'] = $before['paymentBatches'] ?? [];
    }
    if ($role !== 'SALES') {
        $state['customers'] = $before['customers'] ?? [];
    } else {
        $existingCustomers = [];
        foreach ($before['customers'] ?? [] as $customer) {
            $existingCustomers[(string) ($customer['id'] ?? '')] = $customer;
        }
        $jobCustomerIds = [];
        foreach ($before['jobCalls'] ?? [] as $job) {
            $jobCustomerId = trim((string) ($job['customerId'] ?? ''));
            if ($jobCustomerId !== '') $jobCustomerIds[$jobCustomerId] = true;
        }
        $incomingCustomers = is_array($state['customers'] ?? null) ? $state['customers'] : [];
        $incomingCustomerIds = [];
        $newCustomers = [];
        foreach ($incomingCustomers as $customer) {
            if (!is_array($customer)) jsonResponse(['error' => 'Data customer tidak valid'], 400);
            $id = trim((string) ($customer['id'] ?? ''));
            if ($id === '') jsonResponse(['error' => 'Customer ID is required'], 400);
            if (isset($incomingCustomerIds[$id])) jsonResponse(['error' => 'Customer ID tidak boleh duplikat'], 400);
            $incomingCustomerIds[$id] = true;
            if (isset($existingCustomers[$id])) {
                if (!sameJsonValue($existingCustomers[$id], $customer)) {
                    jsonResponse(['error' => 'Hanya Admin yang dapat mengubah atau menghapus master Customer'], 403);
                }
                continue;
            }
            if (isset($jobCustomerIds[$id])) {
                jsonResponse(['error' => 'ID customer tidak dapat dipakai ulang karena masih dirujuk oleh Job lama'], 409);
            }

            $code = trim((string) ($customer['code'] ?? ''));
            $companyName = trim((string) ($customer['companyName'] ?? ''));
            $customerType = (string) ($customer['type'] ?? '');
            $creditTermDays = $customer['creditTermDays'] ?? null;
            if (strlen($id) > 100 || $code === '' || strlen($code) > 100
                || $companyName === '' || strlen($companyName) > 200
                || !in_array($customerType, ['PRINCIPAL', 'CHARTERER', 'SHIPOWNER'], true)
                || strlen((string) ($customer['country'] ?? '')) > 100
                || strlen((string) ($customer['contactPerson'] ?? '')) > 150
                || strlen((string) ($customer['email'] ?? '')) > 255
                || strlen((string) ($customer['phone'] ?? '')) > 50
                || strlen((string) ($customer['address'] ?? '')) > 2000
                || !is_numeric($creditTermDays) || !is_finite((float) $creditTermDays)
                || (float) $creditTermDays < 0 || (float) $creditTermDays > 3650
                || floor((float) $creditTermDays) !== (float) $creditTermDays) {
                jsonResponse(['error' => 'Data master Customer tidak lengkap atau tidak valid'], 400);
            }
            $newCustomers[] = $customer;
        }
        $state['customers'] = array_merge($before['customers'] ?? [], $newCustomers);
    }

    $existingVessels = [];
    foreach ($before['vessels'] ?? [] as $vessel) {
        $existingVessels[(string) ($vessel['id'] ?? '')] = $vessel;
    }
    $incomingVessels = is_array($state['vessels'] ?? null) ? $state['vessels'] : [];
    $incomingVesselIds = [];
    $newVessels = [];
    foreach ($incomingVessels as $vessel) {
        if (!is_array($vessel)) jsonResponse(['error' => 'Data vessel tidak valid'], 400);
        $id = trim((string) ($vessel['id'] ?? ''));
        if ($id === '') jsonResponse(['error' => 'Vessel ID is required'], 400);
        if (isset($incomingVesselIds[$id])) jsonResponse(['error' => 'Vessel ID tidak boleh duplikat'], 400);
        $incomingVesselIds[$id] = true;
        if (isset($existingVessels[$id])) {
            if (!sameJsonValue($existingVessels[$id], $vessel)) {
                jsonResponse(['error' => 'Hanya Admin yang dapat mengubah atau menghapus master Vessel'], 403);
            }
            continue;
        }
        if ($role !== 'SALES') jsonResponse(['error' => 'Hanya Sales yang dapat menambahkan master Vessel'], 403);
        $name = trim((string) ($vessel['name'] ?? ''));
        $vesselType = (string) ($vessel['vesselType'] ?? '');
        $numberFields = ['grt', 'nrt', 'dwt', 'loa', 'beam', 'yearBuilt'];
        $validNumbers = true;
        foreach ($numberFields as $field) {
            if (!is_numeric($vessel[$field] ?? null) || !is_finite((float) $vessel[$field]) || (float) $vessel[$field] < 0) {
                $validNumbers = false;
                break;
            }
        }
        if (strlen($id) > 100 || $name === '' || strlen($name) > 200
            || !in_array($vesselType, ['BULK CARRIER', 'CONTAINER', 'OIL TANKER', 'GENERAL CARGO', 'TUG & BARGE', 'LNG CARRIER'], true)
            || strlen((string) ($vessel['imoNumber'] ?? '')) > 30
            || strlen((string) ($vessel['flag'] ?? '')) > 100
            || !$validNumbers) {
            jsonResponse(['error' => 'Data master Vessel tidak lengkap atau tidak valid'], 400);
        }
        $newVessels[] = $vessel;
    }
    $state['vessels'] = array_merge($before['vessels'] ?? [], $newVessels);
    $state['vendorPartners'] = $before['vendorPartners'] ?? [];
    $state['bankAccounts'] = $before['bankAccounts'] ?? [];
    $state['cashBalanceAdjustments'] = $before['cashBalanceAdjustments'] ?? [];

    $canAddItems = in_array($role, ['SALES', 'FDA'], true);
    foreach (['fixTariffs', 'expensesItems'] as $key) {
        $existing = [];
        foreach ($before[$key] as $item) $existing[(string) $item['id']] = $item;
        $incoming = is_array($state[$key] ?? null) ? $state[$key] : [];
        $incomingIds = [];
        $additions = [];

        foreach ($incoming as $item) {
            $id = (string) ($item['id'] ?? '');
            if ($id === '') jsonResponse(['error' => 'Master data item ID is required'], 400);
            $incomingIds[$id] = true;
            if (isset($existing[$id])) {
                if (normalizedMasterItem($key, $existing[$id]) !== normalizedMasterItem($key, $item)) {
                    jsonResponse(['error' => 'Only administrators can edit or delete master data'], 403);
                }
                continue;
            }
            if (!$canAddItems) jsonResponse(['error' => 'Only Sales and FDA can add service master data'], 403);
            $additions[] = $item;
        }

        if (array_diff_key($existing, $incomingIds)) {
            jsonResponse(['error' => 'Only administrators can edit or delete master data'], 403);
        }
        $state[$key] = array_merge($before[$key], $additions);
    }
}

try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'GET') {
        $actor = requireAuthenticatedUser();
        if (session_status() === PHP_SESSION_ACTIVE) session_write_close();
        $pdo = db();
        $pdo->beginTransaction();
        try {
            $revision = applicationStateRevision($pdo);
            $requestedRevision = trim((string) ($_SERVER['HTTP_X_APP_REVISION'] ?? ''));
            if ($requestedRevision !== '' && hash_equals($requestedRevision, $revision)) {
                $pdo->commit();
                jsonResponse([
                    'state' => null,
                    'initialized' => true,
                    'revision' => $revision,
                    'notModified' => true,
                ]);
            }
            $cached = readStateResponseCache($revision);
            if (is_array($cached)) {
                $cachedState = $cached['state'] ?? null;
                $pdo->commit();
                jsonResponse([
                    'state' => is_array($cachedState) ? $cachedState : null,
                    'initialized' => (bool) ($cached['initialized'] ?? false),
                    'revision' => $revision,
                ]);
            }
            $state = loadAppState();
            $pdo->commit();
        } catch (Throwable $error) {
            if ($pdo->inTransaction()) $pdo->rollBack();
            throw $error;
        }
        $initialized = !empty($state['ports']) || !empty($state['customers']) || !empty($state['vessels']);
        $responsePayload = ['state' => $state, 'initialized' => $initialized, 'revision' => $revision];
        writeStateResponseCache($revision, $responsePayload);
        jsonResponse($responsePayload);
    }

    requireMethod('PUT');
    $actor = requireAuthenticatedUser();
    $isJktFinanceBypass = isJktFinanceActor($actor);
    requireCsrfToken();
    $body = requestJson();
    $state = $body['state'] ?? null;
    if (!is_array($state) || !isset($state['jobCalls']) || !is_array($state['jobCalls'])) {
        jsonResponse(['error' => 'Invalid application state'], 400);
    }
    $revision = $body['revision'] ?? null;
    if (!is_string($revision) || $revision === '') {
        jsonResponse(['error' => 'Application state revision is required'], 400);
    }
    foreach ($state['bankAccounts'] ?? [] as $account) {
        if (!in_array($account['currency'] ?? null, ['IDR', 'USD'], true)) {
            jsonResponse(['error' => 'Setiap rekening bank harus memiliki mata uang IDR atau USD sebelum menyimpan.'], 400);
        }
    }
    if (!is_array($state['cashBalanceAdjustments'] ?? [])) {
        jsonResponse(['error' => 'Invalid cash balance adjustments'], 400);
    }
    if (!is_array($state['paymentBatches'] ?? [])) {
        jsonResponse(['error' => 'Invalid Payment Batch data'], 400);
    }
    foreach ($state['paymentVouchers'] ?? [] as $voucher) {
        if (!validPaymentProofDataUrl($voucher['paymentProofDataUrl'] ?? null)) {
            jsonResponse(['error' => 'Payment proof must be a valid JPG, PNG, or PDF file no larger than 1 MB'], 400);
        }
        $attachmentName = $voucher['requestAttachmentName'] ?? '';
        $attachmentDataUrl = $voucher['requestAttachmentDataUrl'] ?? null;
        if (!is_string($attachmentName)
            || strlen($attachmentName) > 255
            || preg_match('/[\x00-\x1F\x7F]/', $attachmentName)
            || ($attachmentName !== '' && !preg_match('/\.pdf$/i', $attachmentName))
            || ($attachmentDataUrl !== null && !is_string($attachmentDataUrl))
            || !validPaymentRequestAttachmentDataUrl($attachmentDataUrl)
            || (($attachmentName === '') !== ($attachmentDataUrl === null || $attachmentDataUrl === ''))) {
            jsonResponse(['error' => 'Lampiran Request Payment harus berupa PDF valid maksimal 1 MB dan memiliki nama file.'], 400);
        }
    }
    foreach ($state['paymentBatches'] ?? [] as $batch) {
        $proofDataUrl = $batch['paymentProofDataUrl'] ?? null;
        if (($proofDataUrl !== null && !is_string($proofDataUrl)) || !validPaymentProofDataUrl($proofDataUrl)) {
            jsonResponse(['error' => 'Payment Batch proof must be a valid JPG, PNG, or PDF file no larger than 1 MB'], 400);
        }
    }

    $pdo = db();
    $hasRefundData = false;
    foreach ($state['jobCalls'] as $job) {
        foreach ($job['principalReceipts'] ?? [] as $receipt) {
            if (($receipt['refundStatus'] ?? 'NONE') !== 'NONE' || (float) ($receipt['refundAmount'] ?? 0) > 0) {
                $hasRefundData = true;
                break 2;
            }
        }
    }
    if ($hasRefundData) {
        $missingRefundColumns = array_diff(
            ['refund_amount', 'refund_exchange_rate_usd_to_idr', 'refund_date', 'refund_bank_reference', 'refund_status'],
            tableColumns($pdo, 'principal_receipts') ?? [],
        );
        if ($missingRefundColumns) {
            jsonResponse([
                'error' => 'Refund belum bisa disimpan. Terapkan database/migrations/20261021_add_principal_receipt_refunds.sql terlebih dahulu.',
                'code' => 'REFUND_SCHEMA_MISMATCH',
            ], 503);
        }
    }
    $lock = $pdo->query("SELECT GET_LOCK('maritimport_app_state', 10)")->fetchColumn();
    if ((int) $lock !== 1) jsonResponse(['error' => 'Could not lock application state for saving'], 503);
    $before = loadAppState();
    $approvalTargetError = validatePaymentVoucherApprovalTargets($state, $before, $actor);
    if ($approvalTargetError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $approvalTargetError], 403);
    }
    $approvalChangeError = validatePaymentVoucherApprovalChanges($state, $before, $actor);
    if ($approvalChangeError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $approvalChangeError], 403);
    }
    if (json_encode($state['branches'] ?? []) !== json_encode($before['branches'] ?? [])) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'Master branch tidak dapat diubah melalui sinkronisasi state. Gunakan migrasi database yang terkontrol.'], 403);
    }
    $oldCoaById = [];
    foreach ($before['chartOfAccounts'] ?? [] as $account) {
        $oldCoaById[(string) ($account['id'] ?? '')] = $account;
    }
    $newCoaRows = $state['chartOfAccounts'] ?? null;
    if (!is_array($newCoaRows)) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'Data Master COA tidak valid.'], 400);
    }
    $newCoaById = [];
    $usedCoaIds = [];
    foreach ($before['bankAccounts'] ?? [] as $account) {
        if (!empty($account['coaId'])) $usedCoaIds[(string) $account['coaId']] = true;
    }
    foreach ($before['paymentVouchers'] ?? [] as $voucher) {
        foreach ($voucher['items'] ?? [] as $item) {
            if (!empty($item['coaId'])) $usedCoaIds[(string) $item['coaId']] = true;
        }
        foreach ($voucher['paymentJournalLines'] ?? [] as $line) {
            if (!empty($line['coaId'])) $usedCoaIds[(string) $line['coaId']] = true;
        }
        foreach ($voucher['paymentHistory'] ?? [] as $payment) {
            foreach ($payment['paymentJournalLines'] ?? [] as $line) {
                if (!empty($line['coaId'])) $usedCoaIds[(string) $line['coaId']] = true;
            }
        }
        foreach (['paymentSurchargeCoaId', 'paymentOtherExpensesCoaId'] as $field) {
            if (!empty($voucher[$field])) $usedCoaIds[(string) $voucher[$field]] = true;
        }
    }
    $receivableTableExists = (int) $pdo->query(
        "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'accounts_receivable_entries'"
    )->fetchColumn() === 1;
    if ($receivableTableExists) {
        $receivableColumns = array_column($pdo->query('SHOW COLUMNS FROM accounts_receivable_entries')->fetchAll(), 'Field');
        if (in_array('journal_lines', $receivableColumns, true)) {
            foreach ($pdo->query('SELECT journal_lines FROM accounts_receivable_entries WHERE journal_lines IS NOT NULL')->fetchAll(PDO::FETCH_COLUMN) as $storedLines) {
                $storedJournalLines = json_decode((string) $storedLines, true);
                foreach (is_array($storedJournalLines) ? $storedJournalLines : [] as $line) {
                    if (!empty($line['coaId'])) $usedCoaIds[(string) $line['coaId']] = true;
                }
            }
        }
    }
    if (tableColumns($pdo, 'accounting_journal_lines') !== null) {
        foreach ($pdo->query('SELECT DISTINCT coa_id FROM accounting_journal_lines')->fetchAll(PDO::FETCH_COLUMN) as $accountId) {
            if ($accountId !== null && $accountId !== '') $usedCoaIds[(string) $accountId] = true;
        }
    }
    foreach ($newCoaRows as $account) {
        if (!is_array($account)) {
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            jsonResponse(['error' => 'Data Master COA tidak valid.'], 400);
        }
        $id = trim((string) ($account['id'] ?? ''));
        $code = trim((string) ($account['code'] ?? ''));
        $description = trim((string) ($account['accountDesc'] ?? ''));
        $group = trim((string) ($account['accountGroup'] ?? ''));
        if ($id === '' || strlen($id) > 16 || $code === '' || strlen($code) > 20
            || !preg_match('/^[A-Za-z0-9._-]+$/', $code)
            || $description === '' || strlen($description) > 250
            || $group === '' || strlen($group) > 80
            || !is_bool($account['isActive'] ?? null)
            || isset($newCoaById[$id])) {
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            jsonResponse(['error' => 'Kode, nama akun, kelompok, atau status COA tidak valid.'], 400);
        }
        $newCoaById[$id] = $account;
    }
    if (array_diff_key($oldCoaById, $newCoaById)) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'COA tidak dapat dihapus. Nonaktifkan akun yang tidak digunakan agar riwayat tetap terjaga.'], 403);
    }
    if ($newCoaRows !== ($before['chartOfAccounts'] ?? []) && ($actor['role'] ?? '') !== 'ADMIN') {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'Hanya Admin yang dapat mengelola Master COA.'], 403);
    }
    foreach ($newCoaById as $id => $account) {
        $oldAccount = $oldCoaById[$id] ?? null;
        $code = strtolower(trim((string) $account['code']));
        $description = strtolower(trim((string) $account['accountDesc']));
        foreach ($newCoaById as $otherId => $otherAccount) {
            if ($otherId !== $id
                && strtolower(trim((string) ($otherAccount['code'] ?? ''))) === $code
                && strtolower(trim((string) ($otherAccount['accountDesc'] ?? ''))) === $description) {
                $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                jsonResponse(['error' => 'Pasangan kode dan nama akun COA harus unik.'], 409);
            }
        }
        if ($oldAccount === null || strtolower((string) ($oldAccount['code'] ?? '')) !== $code) {
            foreach ($newCoaById as $otherId => $otherAccount) {
                if ($otherId !== $id && strtolower(trim((string) ($otherAccount['code'] ?? ''))) === $code) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'Kode COA sudah digunakan. Kode akun baru harus unik.'], 409);
                }
            }
        }
        if ($oldAccount !== null) {
            $groupChanged = strtolower(trim((string) ($oldAccount['accountGroup'] ?? '')))
                !== strtolower(trim((string) ($account['accountGroup'] ?? '')));
            $deactivated = !empty($oldAccount['isActive']) && empty($account['isActive']);
            if (($groupChanged || $deactivated) && isset($usedCoaIds[$id])) {
                $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                jsonResponse(['error' => 'Kelompok dan status COA yang sudah digunakan pada rekening/transaksi tidak dapat diubah. Kode COA boleh diganti selama kelompok tetap sama.'], 409);
            }
        }
    }
    $state['chartOfAccounts'] = array_values($newCoaRows);
    $activeCoaIds = array_fill_keys(array_column(
        array_values(array_filter($before['chartOfAccounts'] ?? [], static fn (array $account): bool => !empty($account['isActive']))),
        'id',
    ), true);
    $activeCoaGroups = [];
    foreach ($before['chartOfAccounts'] ?? [] as $account) {
        if (!empty($account['isActive'])) {
            $activeCoaGroups[(string) ($account['id'] ?? '')] = (string) ($account['accountGroup'] ?? '');
        }
    }
    $bankAccountsById = [];
    foreach ($state['bankAccounts'] ?? [] as $account) {
        if (isset($account['id'])) $bankAccountsById[(string) $account['id']] = $account;
        $coaId = (string) ($account['coaId'] ?? '');
        if ($coaId !== '' && !isset($activeCoaIds[$coaId])) {
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            jsonResponse(['error' => 'COA rekening bank tidak ditemukan atau tidak aktif. Pilih COA Asset yang berlaku.'], 400);
        }
    }
    $oldPaymentVouchers = [];
    foreach ($before['paymentVouchers'] ?? [] as $voucher) {
        if (isset($voucher['id'])) $oldPaymentVouchers[(string) $voucher['id']] = $voucher;
    }
    foreach ($state['paymentVouchers'] ?? [] as $voucher) {
        $voucherId = (string) ($voucher['id'] ?? '');
        $oldVoucher = $oldPaymentVouchers[$voucherId] ?? [];
        $oldAttachmentName = (string) ($oldVoucher['requestAttachmentName'] ?? '');
        $newAttachmentName = (string) ($voucher['requestAttachmentName'] ?? '');
        $oldAttachmentDataUrl = (string) ($oldVoucher['requestAttachmentDataUrl'] ?? '');
        $newAttachmentDataUrl = (string) ($voucher['requestAttachmentDataUrl'] ?? '');
        if ($oldAttachmentName !== $newAttachmentName || $oldAttachmentDataUrl !== $newAttachmentDataUrl) {
            $requesterId = (string) ($voucher['requestByUserId'] ?? '');
            $actorId = (string) ($actor['id'] ?? '');
            if ($oldVoucher === []) {
                if ($newAttachmentDataUrl !== '' && ($requesterId === '' || $requesterId !== $actorId)) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'Lampiran hanya dapat diunggah oleh pembuat Request Payment.'], 403);
                }
            } else {
                $isRejectedResubmission = ($oldVoucher['status'] ?? '') === 'REJECTED'
                    && ($voucher['status'] ?? '') === 'PENDING_MANAGER'
                    && $requesterId !== ''
                    && $requesterId === (string) ($oldVoucher['requestByUserId'] ?? '')
                    && $requesterId === $actorId;
                if (!$isRejectedResubmission) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'Lampiran voucher hanya dapat diperbarui saat pembuat mengajukan ulang voucher yang ditolak.'], 403);
                }
            }
        }
        $newlyPaid = ($voucher['status'] ?? '') === 'PAID' && ($oldVoucher['status'] ?? '') !== 'PAID';
        if ($newlyPaid) {
            if (($voucher['currency'] ?? 'IDR') === 'USD' && (float) ($voucher['exchangeRateUSDToIDR'] ?? 0) <= 0) {
                $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                jsonResponse(['error' => 'Kurs USD/IDR wajib tersedia untuk pembayaran voucher USD.'], 400);
            }
        }
        if (($oldVoucher['status'] ?? '') === 'PAID' && ($voucher['status'] ?? '') === 'PAID') {
            if (!sameJsonValue($oldVoucher['paymentJournalLines'] ?? [], $voucher['paymentJournalLines'] ?? [])) {
                $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                jsonResponse(['error' => 'Jurnal yang sudah diposting tidak dapat diubah. Gunakan alur koreksi Finance.'], 403);
            }
            $oldItemsById = [];
            foreach ($oldVoucher['items'] ?? [] as $oldItem) {
                if (!empty($oldItem['coaId'])) $oldItemsById[(string) ($oldItem['id'] ?? '')] = (string) $oldItem['coaId'];
            }
            foreach ($voucher['items'] ?? [] as $item) {
                $itemId = (string) ($item['id'] ?? '');
                if (isset($oldItemsById[$itemId]) && $oldItemsById[$itemId] !== (string) ($item['coaId'] ?? '')) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'COA pada voucher yang sudah dibayar tidak dapat diubah. Gunakan alur koreksi voucher jika perlu.'], 403);
                }
            }
            $newItemIds = array_fill_keys(array_map(static fn (array $item): string => (string) ($item['id'] ?? ''), $voucher['items'] ?? []), true);
            foreach (array_keys($oldItemsById) as $oldItemId) {
                if (!isset($newItemIds[$oldItemId])) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'Rincian ber-COA pada voucher yang sudah dibayar tidak dapat dihapus. Gunakan alur koreksi voucher jika perlu.'], 403);
                }
            }
            foreach (['paymentSurchargeCoaId', 'paymentOtherExpensesCoaId'] as $coaField) {
                if (!empty($oldVoucher[$coaField]) && (string) $oldVoucher[$coaField] !== (string) ($voucher[$coaField] ?? '')) {
                    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
                    jsonResponse(['error' => 'COA biaya pada voucher yang sudah dibayar tidak dapat diubah. Gunakan alur koreksi voucher jika perlu.'], 403);
                }
            }
        }
        $oldProof = $oldVoucher['paymentProofDataUrl'] ?? '';
        $newProof = $voucher['paymentProofDataUrl'] ?? '';
        if ($oldProof === $newProof) continue;
        if ($actor['role'] !== 'FINANCE') {
            jsonResponse(['error' => 'Only Finance can upload or change payment proof'], 403);
        }
        if (($voucher['status'] ?? '') !== 'PAID') {
            jsonResponse(['error' => 'Payment proof can only be attached to a paid voucher'], 403);
        }
    }
    $currentRevision = applicationStateRevision($pdo);
    if (!hash_equals($currentRevision, $revision)) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse([
            'error' => 'Data berubah oleh pengguna lain. Muat ulang sebelum menyimpan.',
            'code' => 'STATE_CONFLICT',
            'state' => $before,
            'revision' => $currentRevision,
        ], 409);
    }
    $paymentHistoryError = validatePaymentVoucherPaymentHistories($state, $before);
    if ($paymentHistoryError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $paymentHistoryError], 403);
    }
    $paymentBatchCorrectionError = validatePaymentBatchCorrections($state, $before, $actor);
    if ($paymentBatchCorrectionError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $paymentBatchCorrectionError], 403);
    }
    $paymentBatchError = validatePaymentBatches($state, $before, $actor);
    if ($paymentBatchError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $paymentBatchError], 403);
    }
    $bankCurrencyError = validatePaymentVoucherBankCurrencies($state, $before);
    if ($bankCurrencyError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $bankCurrencyError], 400);
    }
    $bankBranchError = validateBankAccountBranches($state, $before);
    if ($bankBranchError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $bankBranchError], 400);
    }
    $userBranchError = validateUserBranches($state, $before);
    if ($userBranchError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $userBranchError], 400);
    }
    $paymentVoucherBranchError = validatePaymentVoucherBranches($state, $before, $actor);
    if ($paymentVoucherBranchError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $paymentVoucherBranchError], 403);
    }
    $cashAdjustmentError = validateCashBalanceAdjustments($state, $before, $actor);
    if ($cashAdjustmentError !== null) {
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => $cashAdjustmentError], 403);
    }

    if ($actor['role'] !== 'ADMIN') {
        applyNonAdminMasterData($state, $before, (string) $actor['role']);
        $allowed = match ($actor['role']) {
            'SALES' => ['inquiry', 'quotation', 'status', 'currentStage', 'updatedAt', 'vesselId', 'vesselName', 'portId', 'portName', 'customerId', 'customerName', 'currency', 'exchangeRateUSDToIDR', 'eta', 'etd', 'purposeOfCall'],
            'MANAGER_OPS' => ['managerApproval', 'quotation', 'fda', 'status', 'currentStage', 'updatedAt'],
            'FDA' => ['fda', 'fdaItems', 'ap', 'ar', 'principalReceipts', 'principalInvoice', 'status', 'currentStage', 'updatedAt'],
            'FINANCE' => ['ap', 'ar', 'principalReceipts', 'principalInvoice', 'closing', 'status', 'currentStage', 'updatedAt'],
            default => [],
        };
        $oldJobs = [];
        foreach ($before['jobCalls'] as $job) $oldJobs[$job['jobId']] = $job;
        if ($actor['role'] === 'SALES') {
            foreach ($state['jobCalls'] as &$newJob) {
                $jobId = (string) ($newJob['jobId'] ?? '');
                if (!isset($oldJobs[$jobId])) continue;
                if (array_key_exists('operationalData', $oldJobs[$jobId])) {
                    $newJob['operationalData'] = $oldJobs[$jobId]['operationalData'];
                } else {
                    unset($newJob['operationalData']);
                }
                if (array_key_exists('fda', $oldJobs[$jobId])) {
                    $newJob['fda'] = $oldJobs[$jobId]['fda'];
                } else {
                    unset($newJob['fda']);
                }
                if (array_key_exists('principalReceipts', $oldJobs[$jobId])) {
                    $newJob['principalReceipts'] = $oldJobs[$jobId]['principalReceipts'];
                } else {
                    unset($newJob['principalReceipts']);
                }
                if (array_key_exists('closing', $oldJobs[$jobId])) {
                    $newJob['closing'] = $oldJobs[$jobId]['closing'];
                } else {
                    unset($newJob['closing']);
                }
            }
            unset($newJob);
        }
        if ($actor['role'] !== 'FDA') {
            foreach ($state['jobCalls'] as &$newJob) {
                $jobId = (string) ($newJob['jobId'] ?? '');
                if (!isset($oldJobs[$jobId])) continue;
                if (array_key_exists('fdaItems', $oldJobs[$jobId])) {
                    $newJob['fdaItems'] = $oldJobs[$jobId]['fdaItems'];
                } else {
                    unset($newJob['fdaItems']);
                }
            }
            unset($newJob);
        }
        $newJobs = [];
        foreach ($state['jobCalls'] as $job) $newJobs[$job['jobId']] = $job;
        $changedJobIds = [];
        $deletedJobIds = [];
        foreach ($oldJobs as $jobId => $oldJob) {
            $newJob = $newJobs[$jobId] ?? null;
            if (!isset($newJobs[$jobId])) {
                $canSalesDelete = $actor['role'] === 'SALES'
                    && empty($oldJob['voidedAt'])
                    && ($oldJob['managerApproval']['status'] ?? '') !== 'APPROVED'
                    && !in_array(($oldJob['quotation']['epda']['status'] ?? 'DRAFT'), ['SUBMITTED', 'APPROVED'], true)
                    && !($oldJob['fda']['fdaApproved'] ?? false)
                    && in_array(($oldJob['fda']['approvalStatus'] ?? 'DRAFT'), ['DRAFT', 'REJECTED'], true)
                    && empty($oldJob['closing']['isClosed'])
                    && ($oldJob['currentStage'] ?? '') !== 'CLOSED'
                    && ($oldJob['status'] ?? '') !== 'CLOSED'
                    && branchNameKey((string) ($oldJob['inquiry']['createdByBranch'] ?? ''))
                        === branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''));
                if (!$canSalesDelete) jsonResponse(['error' => 'Deleting this job is not allowed'], 403);
                $changedJobIds[] = $jobId;
                $deletedJobIds[] = $jobId;
                continue;
            }
            $jobBranch = branchNameKey((string) ($oldJob['inquiry']['createdByBranch'] ?? ''));
            $actorBranch = branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''));
            $jobBranchId = branchIdKey((string) ($oldJob['inquiry']['createdByBranchId'] ?? ''));
            $actorBranchId = branchIdKey((string) ($actor['branch_id'] ?? ''));
            $jobBranchMismatch = ($actorBranch !== '' && $jobBranch !== '' && $jobBranch !== $actorBranch)
                || ($actorBranchId !== '' && $jobBranchId !== '' && $jobBranchId !== $actorBranchId);
            $jobChanged = !sameJsonValue($oldJob, $newJob);
            $isJktFinanceCrossBranchJob = $jobBranchMismatch && $isJktFinanceBypass;
            if ($jobChanged && $jobBranchMismatch
                && in_array($actor['role'], ['SALES', 'MANAGER_OPS', 'FDA', 'FINANCE'], true)
                && !$isJktFinanceCrossBranchJob) {
                jsonResponse(['error' => 'Job hanya dapat diproses oleh user pada branch pemiliknya'], 403);
            }
            if ($jobChanged && $isJktFinanceCrossBranchJob
                && !sameJsonValue($oldJob['ap'] ?? [], $newJob['ap'] ?? [])) {
                jsonResponse(['error' => 'Pembayaran vendor tetap harus diproses oleh branch pemilik Job'], 403);
            }
            $voidFields = ['voidedAt', 'voidedBy', 'voidReason'];
            $voidFieldsChanged = false;
            foreach ($voidFields as $field) {
                if (trim((string) ($oldJob[$field] ?? '')) !== trim((string) ($newJob[$field] ?? ''))) {
                    $voidFieldsChanged = true;
                    break;
                }
            }
            $isSalesVoidUpdate = false;
            if ($voidFieldsChanged) {
                $voidedAt = (string) ($newJob['voidedAt'] ?? '');
                $isSalesVoidUpdate = $actor['role'] === 'SALES'
                    && empty($oldJob['voidedAt'])
                    && trim($voidedAt) !== ''
                    && strtotime($voidedAt) !== false
                    && trim((string) ($newJob['voidedBy'] ?? '')) === trim((string) $actor['name'])
                    && trim((string) ($newJob['voidReason'] ?? '')) !== ''
                    && branchNameKey((string) ($oldJob['inquiry']['createdByBranch'] ?? ''))
                        === branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''))
                    && (branchIdKey((string) ($oldJob['inquiry']['createdByBranchId'] ?? '')) === ''
                        || branchIdKey((string) ($oldJob['inquiry']['createdByBranchId'] ?? '')) === branchIdKey((string) ($actor['branch_id'] ?? '')))
                    && ($oldJob['managerApproval']['status'] ?? '') !== 'APPROVED'
                    && ($oldJob['quotation']['epda']['status'] ?? '') !== 'SUBMITTED'
                    && ($oldJob['quotation']['epda']['status'] ?? '') !== 'APPROVED'
                    && !($oldJob['fda']['fdaApproved'] ?? false)
                    && in_array(($oldJob['fda']['approvalStatus'] ?? 'DRAFT'), ['DRAFT', 'REJECTED'], true)
                    && empty($oldJob['closing']['isClosed'])
                    && ($oldJob['currentStage'] ?? '') !== 'CLOSED'
                    && ($oldJob['status'] ?? '') !== 'CLOSED';
                if (!$isSalesVoidUpdate) jsonResponse(['error' => 'Job cannot be voided'], 403);
            }
            foreach (array_unique(array_merge(array_keys($oldJob), array_keys($newJob))) as $key) {
                $oldValue = $oldJob[$key] ?? null;
                $newValue = $newJob[$key] ?? null;
                $isAllowedVoidField = $isSalesVoidUpdate && in_array($key, $voidFields, true);
                $sameVoidField = in_array($key, $voidFields, true)
                    && trim((string) ($oldValue ?? '')) === trim((string) ($newValue ?? ''));
                $sameManagerApproval = $actor['role'] === 'SALES'
                    && $key === 'managerApproval'
                    && normalizedManagerApproval(is_array($oldValue) ? $oldValue : [])
                        === normalizedManagerApproval(is_array($newValue) ? $newValue : []);
                $sameCreatedAt = $key === 'createdAt'
                    && is_string($oldValue)
                    && is_string($newValue)
                    && strtotime($oldValue) !== false
                    && strtotime($oldValue) === strtotime($newValue);
                if (
                    !in_array($key, $allowed, true)
                    && !$isAllowedVoidField
                    && !$sameVoidField
                    && !$sameManagerApproval
                    && !$sameCreatedAt
                    && json_encode($oldValue) !== json_encode($newValue)
                ) {
                    jsonResponse(['error' => 'This role cannot change job field: ' . $key], 403);
                }
            }
            if ($actor['role'] === 'FDA') {
                $oldReceipts = $oldJob['principalReceipts'] ?? [];
                $newReceipts = $newJob['principalReceipts'] ?? [];
                $oldReceiptsById = [];
                $newReceiptsById = [];
                foreach ($oldReceipts as $receipt) {
                    if (isset($receipt['id'])) $oldReceiptsById[$receipt['id']] = $receipt;
                }
                foreach ($newReceipts as $receipt) {
                    if (!isset($receipt['id']) || isset($newReceiptsById[$receipt['id']])) {
                        jsonResponse(['error' => 'Advance Payment receipt IDs must be unique'], 403);
                    }
                    $newReceiptsById[$receipt['id']] = $receipt;
                }
                foreach ($oldReceipts as $receipt) {
                    $receiptId = $receipt['id'] ?? null;
                    if (!isset($receiptId, $newReceiptsById[$receiptId])) {
                        if (($receipt['paymentType'] ?? '') !== 'ADVANCE_PAYMENT') {
                            jsonResponse(['error' => 'FDA cannot remove invoice payment receipts'], 403);
                        }
                        continue;
                    }
                    $updatedReceipt = $newReceiptsById[$receiptId];
                    if (json_encode($receipt) === json_encode($updatedReceipt)) continue;
                    if (($receipt['paymentType'] ?? '') !== 'ADVANCE_PAYMENT'
                        || ($updatedReceipt['paymentType'] ?? '') !== 'ADVANCE_PAYMENT'
                        || immutableReceiptFields($receipt) !== immutableReceiptFields($updatedReceipt)
                        || !validAdvancePaymentReceipt($updatedReceipt, (string) $jobId)) {
                        jsonResponse(['error' => 'FDA may only edit the date, amount, or remark of a valid Advance Payment receipt'], 403);
                    }
                }
                foreach ($newReceipts as $receipt) {
                    if (isset($oldReceiptsById[$receipt['id']])) continue;
                    if (!validAdvancePaymentReceipt($receipt, (string) $jobId)) {
                        jsonResponse(['error' => 'FDA may only add valid Advance Payment receipts'], 403);
                    }
                }
            }
            if ($actor['role'] === 'FINANCE') {
                $oldReceipts = $oldJob['principalReceipts'] ?? [];
                $newReceipts = $newJob['principalReceipts'] ?? [];
                $oldReceiptsById = [];
                $newReceiptsById = [];
                foreach ($oldReceipts as $receipt) {
                    if (isset($receipt['id'])) $oldReceiptsById[$receipt['id']] = $receipt;
                }
                foreach ($newReceipts as $receipt) {
                    if (!isset($receipt['id']) || isset($newReceiptsById[$receipt['id']])) {
                        jsonResponse(['error' => 'Receipt IDs must be unique'], 403);
                    }
                    $newReceiptsById[$receipt['id']] = $receipt;
                }
                $requiresBankSnapshotColumns = false;
                foreach ($newReceipts as $receipt) {
                    if (!isset($oldReceiptsById[$receipt['id']]) && !str_starts_with((string) $receipt['id'], 'FIN-AR-')) {
                        $requiresBankSnapshotColumns = true;
                        break;
                    }
                }
                if (!$requiresBankSnapshotColumns) {
                    foreach ($oldReceipts as $receipt) {
                        $receiptId = (string) ($receipt['id'] ?? '');
                        $updatedReceipt = $newReceiptsById[$receiptId] ?? null;
                        if (($receipt['refundStatus'] ?? 'NONE') !== 'PAID'
                            && ($updatedReceipt['refundStatus'] ?? 'NONE') === 'PAID') {
                            $requiresBankSnapshotColumns = true;
                            break;
                        }
                    }
                }
                if ($requiresBankSnapshotColumns) {
                    $requiredReceiptColumns = [
                        'received_bank_account_id', 'received_bank_name', 'received_account_name', 'received_account_number',
                        'refund_bank_account_id', 'refund_bank_name', 'refund_account_name', 'refund_account_number',
                    ];
                    $availableReceiptColumns = tableColumns($pdo, 'principal_receipts') ?? [];
                    if (array_diff($requiredReceiptColumns, $availableReceiptColumns)) {
                        jsonResponse(['error' => 'Database belum siap menyimpan rekening penerimaan/refund. Jalankan migrasi 20261040_add_principal_receipt_bank_accounts.sql.'], 503);
                    }
                }
                foreach ($oldReceipts as $receipt) {
                    $receiptId = $receipt['id'] ?? null;
                    if (!isset($receiptId, $newReceiptsById[$receiptId])) {
                        if (($receipt['refundStatus'] ?? 'NONE') !== 'NONE' || str_starts_with((string) $receiptId, 'FIN-AR-')) {
                            jsonResponse(['error' => 'Receipts with refunds or Finance AR projections cannot be removed'], 403);
                        }
                        continue;
                    }
                    $updatedReceipt = $newReceiptsById[$receiptId];
                    if (json_encode($receipt) === json_encode($updatedReceipt)) continue;
                    if (immutablePrincipalPaymentFields($receipt) !== immutablePrincipalPaymentFields($updatedReceipt)
                        || !validPrincipalReceiptRecord($updatedReceipt, (string) $jobId)) {
                        jsonResponse(['error' => 'Finance cannot change the original receipt when recording a refund'], 403);
                    }
                    $oldRefundStatus = $receipt['refundStatus'] ?? 'NONE';
                    $newRefundStatus = $updatedReceipt['refundStatus'] ?? 'NONE';
                    if ((float) ($receipt['refundAmount'] ?? 0) !== (float) ($updatedReceipt['refundAmount'] ?? 0)
                        || ($oldRefundStatus === 'NONE' && $newRefundStatus !== 'NONE')
                        || ($oldRefundStatus === 'NONE' && $newRefundStatus === 'NONE')
                        || ($oldRefundStatus === 'PENDING' && $newRefundStatus !== 'PAID')
                        || $oldRefundStatus === 'PAID') {
                        jsonResponse(['error' => 'Only a pending refund can be confirmed as paid'], 403);
                    }
                    if ($newRefundStatus === 'PAID' && !validReceiptBankAccountSnapshot($updatedReceipt, 'refund', $bankAccountsById, $actor)) {
                        jsonResponse(['error' => 'Rekening perusahaan untuk transfer refund tidak valid atau bukan milik branch aktif.'], 403);
                    }
                }
                foreach ($newReceipts as $receipt) {
                    if (isset($oldReceiptsById[$receipt['id']])) continue;
                    if (str_starts_with((string) $receipt['id'], 'FIN-AR-')) continue;
                    jsonResponse(['error' => 'Finance cannot add principal receipts from Job Invoice. Record incoming payments through Accounts Receivable.'], 403);
                }
            }
            if ($actor['role'] === 'MANAGER_OPS'
                && ($newJob['managerApproval']['status'] ?? '') === 'APPROVED'
                && ($oldJob['managerApproval']['status'] ?? '') !== 'APPROVED'
                && ($oldJob['quotation']['epda']['status'] ?? '') !== 'SUBMITTED') {
                jsonResponse(['error' => 'EPDA must be submitted before manager approval'], 403);
            }
            if ($actor['role'] === 'MANAGER_OPS'
                && ($newJob['fda']['approvalStatus'] ?? '') === 'APPROVED'
                && ($oldJob['fda']['approvalStatus'] ?? '') !== 'APPROVED'
                && ($oldJob['fda']['approvalStatus'] ?? '') !== 'SUBMITTED') {
                jsonResponse(['error' => 'FDA must be submitted before manager approval'], 403);
            }
            if ($actor['role'] === 'FDA') {
                $oldFda = is_array($oldJob['fda'] ?? null) ? $oldJob['fda'] : [];
                $newFda = is_array($newJob['fda'] ?? null) ? $newJob['fda'] : [];
                $oldFdaStatus = (string) ($oldFda['approvalStatus'] ?? 'DRAFT');
                $isFdaLocked = in_array($oldFdaStatus, ['SUBMITTED', 'APPROVED'], true)
                    || !empty($oldFda['fdaApproved'])
                    || ($oldJob['currentStage'] ?? '') === 'CLOSED'
                    || ($oldJob['status'] ?? '') === 'CLOSED'
                    || !empty($oldJob['closing']['isClosed']);
                if ($isFdaLocked && !sameJsonValue($oldJob, $newJob)) {
                    jsonResponse(['error' => 'FDA yang sudah dikirim, disetujui, atau ditutup tidak dapat diubah'], 403);
                }

                if (($oldJob['managerApproval']['status'] ?? '') !== 'APPROVED'
                    && !sameJsonValue($oldJob, $newJob)) {
                    $editableJobFields = ['fda', 'fdaItems', 'principalInvoice', 'currentStage', 'updatedAt'];
                    foreach (array_unique(array_merge(array_keys($oldJob), array_keys($newJob))) as $key) {
                        if (!in_array($key, $editableJobFields, true)
                            && !sameJsonValue($oldJob[$key] ?? null, $newJob[$key] ?? null)) {
                            jsonResponse(['error' => 'Sebelum Manager Approval, FDA hanya dapat mengubah item biaya dan data persiapan FDA'], 403);
                        }
                    }
                    if (($newJob['currentStage'] ?? '') !== ($oldJob['currentStage'] ?? '')
                        && ($newJob['currentStage'] ?? '') !== 'FDA') {
                        jsonResponse(['error' => 'FDA hanya dapat memindahkan tahap Job ke FDA'], 403);
                    }

                    $editableFdaFields = [
                        'currency',
                        'exchangeRateUSDToIDR',
                        'eta',
                        'etd',
                        'etaRemarks',
                        'etdRemarks',
                        'pph23Applied',
                        'globalVatApplied',
                        'discountAmount',
                        'pdfFileName',
                        'pdfDataUrl',
                    ];
                    foreach (array_unique(array_merge(array_keys($oldFda), array_keys($newFda))) as $field) {
                        if (!in_array($field, $editableFdaFields, true)
                            && !sameJsonValue($oldFda[$field] ?? null, $newFda[$field] ?? null)) {
                            jsonResponse(['error' => 'Data approval atau invoice FDA belum dapat diubah sebelum Manager Approval'], 403);
                        }
                    }

                    $oldInvoice = is_array($oldJob['principalInvoice'] ?? null) ? $oldJob['principalInvoice'] : [];
                    $newInvoice = is_array($newJob['principalInvoice'] ?? null) ? $newJob['principalInvoice'] : [];
                    $settlementFields = [
                        'advanceDeductedUSD',
                        'advanceDeductedIDR',
                        'balanceDueUSD',
                        'balanceDueIDR',
                        'status',
                    ];
                    foreach (array_unique(array_merge(array_keys($oldInvoice), array_keys($newInvoice))) as $field) {
                        if (!in_array($field, $settlementFields, true)
                            && !sameJsonValue($oldInvoice[$field] ?? null, $newInvoice[$field] ?? null)) {
                            jsonResponse(['error' => 'Invoice principal hanya dapat diperbarui melalui proses FDA yang sah'], 403);
                        }
                    }
                    if (($oldInvoice['status'] ?? null) !== ($newInvoice['status'] ?? null)
                        && ($newInvoice['status'] ?? null) !== 'ISSUED') {
                        jsonResponse(['error' => 'Status invoice principal tidak dapat diubah sebelum FDA dikirim'], 403);
                    }
                }
            }
            if (!sameJsonValue($oldJob, $newJob)) $changedJobIds[] = $jobId;
        }
        if ($actor['role'] !== 'SALES' && count($newJobs) !== count($oldJobs)) {
            jsonResponse(['error' => 'Only Sales can create jobs'], 403);
        }
        if ($actor['role'] === 'SALES') {
            foreach ($newJobs as $jobId => $newJob) {
                if (!isset($oldJobs[$jobId])) {
                    if (branchNameKey((string) ($newJob['inquiry']['createdByBranch'] ?? '')) !== branchNameKey((string) ($actor['branch_name'] ?? $actor['branch'] ?? ''))
                        || branchIdKey((string) ($newJob['inquiry']['createdByBranchId'] ?? '')) !== branchIdKey((string) ($actor['branch_id'] ?? ''))) {
                        jsonResponse(['error' => 'New jobs must belong to the active Sales branch'], 403);
                    }
                    $changedJobIds[] = $jobId;
                }
            }
        }
        $state['auditLogs'] = $before['auditLogs'];
        foreach (array_unique($changedJobIds) as $jobId) {
            $isDeletedJob = in_array($jobId, $deletedJobIds, true);
            array_unshift($state['auditLogs'], [
                'id' => 'AUD-' . bin2hex(random_bytes(12)),
                'timestamp' => gmdate('c'),
                'actorId' => $actor['id'] ?? null,
                'actorName' => $actor['name'],
                'role' => $actor['role'],
                'action' => $isDeletedJob ? 'DELETE' : 'SYNC',
                'entity' => 'VESSEL_CALL',
                'entityId' => $jobId,
                'description' => $isDeletedJob
                    ? 'Sales menghapus inquiry dan vessel call secara permanen.'
                    : (isset($oldJobs[$jobId])
                        ? describeJobUpdate($oldJobs[$jobId], $newJobs[$jobId] ?? [], (string) $actor['role'])
                        : 'Sales membuat inquiry dan vessel call baru.'),
            ]);
        }
        if ($actor['role'] === 'FINANCE') {
            $oldVouchersById = [];
            foreach ($before['paymentVouchers'] ?? [] as $voucher) {
                if (isset($voucher['id'])) $oldVouchersById[(string) $voucher['id']] = $voucher;
            }
            foreach ($state['paymentVouchers'] ?? [] as $voucher) {
                $id = (string) ($voucher['id'] ?? '');
                $oldVoucher = $oldVouchersById[$id] ?? null;
                if ($oldVoucher === null
                    || ($oldVoucher['status'] ?? 'PENDING_MANAGER') !== 'APPROVED'
                    || ($voucher['status'] ?? '') !== 'REJECTED') {
                    continue;
                }
                array_unshift($state['auditLogs'], [
                    'id' => 'AUD-' . bin2hex(random_bytes(12)),
                    'timestamp' => gmdate('c'),
                    'actorId' => $actor['id'] ?? null,
                    'actorName' => $actor['name'],
                    'role' => $actor['role'],
                    'action' => 'REJECT',
                    'entity' => 'PAYMENT_VOUCHER',
                    'entityId' => $id,
                    'description' => 'Finance mengembalikan payment voucher ' . (string) ($voucher['requestNumber'] ?? $id)
                        . ' kepada pengaju. Alasan: ' . trim((string) ($voucher['managerNote'] ?? '')),
                ]);
            }
            $oldPaymentBatchIds = array_fill_keys(array_map(
                static fn (array $batch): string => (string) ($batch['id'] ?? ''),
                $before['paymentBatches'] ?? [],
            ), true);
            foreach ($state['paymentBatches'] ?? [] as $batch) {
                if (isset($oldPaymentBatchIds[(string) ($batch['id'] ?? '')])) continue;
                array_unshift($state['auditLogs'], [
                    'id' => 'AUD-' . bin2hex(random_bytes(12)),
                    'timestamp' => gmdate('c'),
                    'actorId' => $actor['id'] ?? null,
                    'actorName' => $actor['name'],
                    'role' => $actor['role'],
                    'action' => 'PAY',
                    'entity' => 'PAYMENT_BATCH',
                    'entityId' => (string) ($batch['id'] ?? ''),
                    'description' => 'Finance membayar ' . count($batch['allocations'] ?? [])
                        . ' voucher melalui Payment Batch mulai PV ' . (string) ($batch['batchNumber'] ?? ''),
                ]);
            }
        }
        $oldBatchesById = [];
        foreach ($before['paymentBatches'] ?? [] as $batch) {
            $oldBatchesById[(string) ($batch['id'] ?? '')] = $batch;
        }
        foreach ($state['paymentBatches'] ?? [] as $batch) {
            $batchId = (string) ($batch['id'] ?? '');
            $oldCorrections = [];
            foreach ($oldBatchesById[$batchId]['correctionRequests'] ?? [] as $correction) {
                $oldCorrections[(string) ($correction['id'] ?? '')] = $correction;
            }
            foreach ($batch['correctionRequests'] ?? [] as $correction) {
                $correctionId = (string) ($correction['id'] ?? '');
                $oldCorrection = $oldCorrections[$correctionId] ?? null;
                $decisions = is_array($correction['decisions'] ?? null) ? $correction['decisions'] : [];
                $lastDecision = $decisions ? $decisions[array_key_last($decisions)] : [];
                $action = $oldCorrection === null ? 'REQUEST' : (($lastDecision['decision'] ?? '') === 'APPROVED' ? 'APPROVE' : 'REJECT');
                if ($oldCorrection !== null && count($correction['decisions'] ?? []) === count($oldCorrection['decisions'] ?? [])) continue;
                array_unshift($state['auditLogs'], [
                    'id' => 'AUD-' . bin2hex(random_bytes(12)),
                    'timestamp' => gmdate('c'),
                    'actorId' => $actor['id'] ?? null,
                    'actorName' => $actor['name'],
                    'role' => $actor['role'],
                    'action' => $action,
                    'entity' => 'PAYMENT_BATCH_CORRECTION',
                    'entityId' => $correctionId,
                    'description' => $oldCorrection === null
                        ? 'Finance meminta koreksi Payment Batch ' . (string) ($batch['batchNumber'] ?? '')
                            . (!empty($correction['correctedPrintDate'])
                                ? ' untuk tanggal cetak ' . (string) $correction['correctedPrintDate']
                                : '')
                            . (array_key_exists('correctedBankCharge', $correction)
                                ? ' dan Bank Charge menjadi ' . (string) $correction['correctedBankCharge'] . ' ' . (string) ($batch['currency'] ?? '')
                                : '')
                            . '. Alasan: ' . trim((string) ($correction['reason'] ?? ''))
                        : 'Pejabat yang ditunjuk ' . ($action === 'APPROVE' ? 'menyetujui' : 'menolak')
                            . ' koreksi Payment Batch ' . (string) ($batch['batchNumber'] ?? '') . '.'
                            . (($correction['status'] ?? '') === 'APPROVED' && array_key_exists('correctedBankCharge', $correction)
                                ? ' Bank Charge dikoreksi menjadi ' . (string) $correction['correctedBankCharge'] . ' ' . (string) ($batch['currency'] ?? '') . '.'
                                : '')
                            . (($lastDecision['note'] ?? '') !== ''
                                ? ' Catatan: ' . trim((string) $lastDecision['note'])
                                : ''),
                ]);
            }
        }
        $state['auditLogs'] = array_slice($state['auditLogs'], 0, 1000);
    }

    $incomingAuditLogIds = array_fill_keys(array_map(
        static fn (array $log): string => (string) ($log['id'] ?? ''),
        $state['auditLogs'] ?? [],
    ), true);
    $state['auditLogs'] = array_merge(
        array_values(array_filter(
            $before['auditLogs'] ?? [],
            static fn (array $log): bool => !isset($incomingAuditLogIds[(string) ($log['id'] ?? '')]),
        )),
        $state['auditLogs'] ?? [],
    );

    $savedRevision = replaceAppState($state);
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    jsonResponse(['ok' => true, 'revision' => $savedRevision]);
} catch (DatabaseSchemaException $error) {
    error_log('MaritimPort database schema error: ' . $error->getMessage());
    jsonResponse(['error' => $error->getMessage()], 500);
} catch (PDOException $error) {
    error_log('MaritimPort state database error: ' . $error->getMessage());
    jsonResponse(['error' => 'Database operation failed', 'details' => $config['debug'] ? $error->getMessage() : null], 500);
} catch (Throwable $error) {
    error_log('MaritimPort state error: ' . $error->getMessage());
    jsonResponse(['error' => 'State synchronization failed', 'details' => $config['debug'] ? $error->getMessage() : null], 500);
}