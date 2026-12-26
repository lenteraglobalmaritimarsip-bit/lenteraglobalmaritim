<?php

declare(strict_types=1);

require_once __DIR__ . '/repository.php';

final class PaymentVoucherWriteException extends RuntimeException
{
}

function paymentVoucherString(array $input, string $key, int $maxLength, bool $required = false): string
{
    $value = $input[$key] ?? '';
    if (!is_string($value)) {
        throw new PaymentVoucherWriteException("Field {$key} tidak valid.", 400);
    }
    $value = trim($value);
    if (($required && $value === '') || strlen($value) > $maxLength) {
        throw new PaymentVoucherWriteException("Field {$key} wajib diisi dan maksimal {$maxLength} karakter.", 400);
    }
    return $value;
}

function paymentVoucherDate(array $input, string $key): string
{
    $value = paymentVoucherString($input, $key, 10, true);
    $date = DateTimeImmutable::createFromFormat('!Y-m-d', $value);
    $errors = DateTimeImmutable::getLastErrors();
    if (!$date || ($errors !== false && ($errors['warning_count'] > 0 || $errors['error_count'] > 0))
        || $date->format('Y-m-d') !== $value) {
        throw new PaymentVoucherWriteException("Tanggal {$key} tidak valid.", 400);
    }
    return $value;
}

function paymentVoucherNumber(array $input, string $key, float $default = 0): float
{
    $value = $input[$key] ?? $default;
    if (!is_int($value) && !is_float($value) && !(is_string($value) && is_numeric($value))) {
        throw new PaymentVoucherWriteException("Nilai {$key} tidak valid.", 400);
    }
    $number = (float) $value;
    if (!is_finite($number)) {
        throw new PaymentVoucherWriteException("Nilai {$key} tidak valid.", 400);
    }
    return $number;
}

function paymentVoucherBoolean(array $input, string $key, bool $default = false): bool
{
    $value = $input[$key] ?? $default;
    if (!is_bool($value)) {
        throw new PaymentVoucherWriteException("Nilai {$key} tidak valid.", 400);
    }
    return $value;
}

function normalizePaymentVoucherItems(mixed $value, string $jobInfo): array
{
    if (!is_array($value) || count($value) === 0 || count($value) > 500) {
        throw new PaymentVoucherWriteException('Voucher harus memiliki 1 sampai 500 item.', 400);
    }

    $items = [];
    $ids = [];
    foreach ($value as $item) {
        if (!is_array($item)) {
            throw new PaymentVoucherWriteException('Detail item voucher tidak valid.', 400);
        }
        $id = paymentVoucherString($item, 'id', 100, true);
        if (!preg_match('/^[A-Za-z0-9._:-]+$/', $id) || isset($ids[$id])) {
            throw new PaymentVoucherWriteException('ID detail item tidak valid atau duplikat.', 400);
        }
        $ids[$id] = true;
        $jobNumber = paymentVoucherString($item, 'jobNumber', 100, true);
        $itemService = paymentVoucherString($item, 'itemService', 250, true);
        $customerName = paymentVoucherString($item, 'customerName', 200);
        $amount = paymentVoucherNumber($item, 'amount');
        $quantity = paymentVoucherNumber($item, 'quantity', 1);
        $price = paymentVoucherNumber($item, 'price', $amount);
        $vatRate = paymentVoucherNumber($item, 'vatRate');
        $pphRate = paymentVoucherNumber($item, 'pphRate');
        $vatAmount = paymentVoucherNumber($item, 'vatAmount');
        $total = paymentVoucherNumber($item, 'total');
        $pph23Amount = paymentVoucherNumber($item, 'pph23Amount');
        $paidAmount = paymentVoucherNumber($item, 'paidAmount');
        $vatApplied = paymentVoucherBoolean($item, 'vatApplied');
        $pph23Applied = paymentVoucherBoolean($item, 'pph23Applied');
        $pphManual = paymentVoucherBoolean($item, 'pphManual');
        $tariffType = paymentVoucherString($item, 'tariffType', 20) ?: 'FIXED';
        if (!in_array($tariffType, ['FIXED', 'VARIABLE', 'QTY_CARGO'], true)
            || $amount <= 0
            || $price < 0
            || $quantity <= 0
            || $vatRate < 0 || $vatRate > 1
            || $pphRate < 0 || $pphRate > 1
            || $vatAmount < 0 || $total < 0 || $pph23Amount < 0) {
            throw new PaymentVoucherWriteException("Nilai item {$itemService} tidak valid.", 400);
        }
        if ($jobInfo === 'JOB_VESSEL' && $jobNumber === '') {
            throw new PaymentVoucherWriteException('JOB Number wajib diisi untuk voucher JOB Vessel.', 400);
        }
        $documentType = paymentVoucherString($item, 'documentType', 10);
        if ($documentType !== '' && !in_array($documentType, ['FDA', 'FPDA'], true)) {
            throw new PaymentVoucherWriteException('Tipe dokumen item tidak valid.', 400);
        }
        $items[] = [
            'id' => $id,
            'jobNumber' => $jobNumber,
            'documentType' => $documentType ?: null,
            'documentNumber' => paymentVoucherString($item, 'documentNumber', 180) ?: null,
            'customerName' => $customerName,
            'itemService' => $itemService,
            'category' => paymentVoucherString($item, 'category', 100),
            'tariffType' => $tariffType,
            'price' => $price,
            'quantity' => $quantity,
            'unit' => paymentVoucherString($item, 'unit', 60) ?: null,
            'remarks' => paymentVoucherString($item, 'remarks', 10000) ?: null,
            'amount' => $amount,
            'vatApplied' => $vatApplied,
            'vatRate' => $vatRate,
            'vatAmount' => $vatAmount,
            'total' => $total,
            'pph23Applied' => $pph23Applied,
            'pphRate' => $pphRate,
            'pphManual' => $pphManual,
            'pph23Amount' => $pph23Amount,
            'paidAmount' => $paidAmount,
        ];
    }
    return $items;
}

function normalizePaymentVoucherInput(array $input, string $action): array
{
    $currency = paymentVoucherString($input, 'currency', 3, true);
    $jobInfo = paymentVoucherString($input, 'jobInfo', 20, true);
    if (!in_array($currency, ['IDR', 'USD'], true) || !in_array($jobInfo, ['OPERASIONAL', 'JOB_VESSEL'], true)) {
        throw new PaymentVoucherWriteException('Mata uang atau jenis JOB voucher tidak valid.', 400);
    }

    $exchangeRate = paymentVoucherNumber($input, 'exchangeRateUSDToIDR');
    $exchangeRateDate = paymentVoucherString($input, 'exchangeRateDate', 10);
    if ($currency === 'USD') {
        if ($exchangeRate <= 0) {
            throw new PaymentVoucherWriteException('Kurs USD/IDR wajib tersedia untuk voucher USD.', 400);
        }
        if ($exchangeRateDate !== '') $exchangeRateDate = paymentVoucherDate(['date' => $exchangeRateDate], 'date');
    } else {
        $exchangeRate = 0;
        $exchangeRateDate = '';
    }

    $attachmentName = paymentVoucherString($input, 'requestAttachmentName', 255);
    $attachmentDataUrl = $input['requestAttachmentDataUrl'] ?? '';
    if ($attachmentDataUrl !== '' && !is_string($attachmentDataUrl)) {
        throw new PaymentVoucherWriteException('Lampiran Request Payment tidak valid.', 400);
    }
    if ($attachmentName !== '' && (!preg_match('/\.pdf$/i', $attachmentName) || preg_match('/[\x00-\x1F\x7F]/', $attachmentName))) {
        throw new PaymentVoucherWriteException('Nama lampiran harus berupa file PDF yang valid.', 400);
    }
    if ($attachmentDataUrl !== '') {
        if ($attachmentName === ''
            || !preg_match('/^data:application\/pdf;base64,([A-Za-z0-9+\/]+={0,2})$/', $attachmentDataUrl, $matches)) {
            throw new PaymentVoucherWriteException('Lampiran Request Payment harus berupa PDF valid.', 400);
        }
        $attachmentBytes = base64_decode($matches[1], true);
        if (!is_string($attachmentBytes) || strlen($attachmentBytes) > 1048576 || substr($attachmentBytes, 0, 5) !== '%PDF-') {
            throw new PaymentVoucherWriteException('Lampiran Request Payment maksimal 1 MB dan harus berupa PDF valid.', 400);
        }
    } elseif ($attachmentName !== '') {
        throw new PaymentVoucherWriteException('Data file lampiran tidak tersedia.', 400);
    }

    $items = normalizePaymentVoucherItems($input['items'] ?? null, $jobInfo);
    $totalPaidAmount = array_sum(array_column($items, 'paidAmount'));
    $providedTotal = paymentVoucherNumber($input, 'totalPaidAmount');
    if (abs($totalPaidAmount - $providedTotal) > 0.01) {
        throw new PaymentVoucherWriteException('Total voucher tidak sesuai dengan jumlah Paid Amount item.', 400);
    }

    $normalized = [
        'requestDate' => paymentVoucherDate($input, 'requestDate'),
        'requestedPaymentDate' => paymentVoucherDate($input, 'requestedPaymentDate'),
        'currency' => $currency,
        'exchangeRateUSDToIDR' => $exchangeRate,
        'exchangeRateDate' => $exchangeRateDate,
        'jobInfo' => $jobInfo,
        'vendorPartnerId' => paymentVoucherString($input, 'vendorPartnerId', 100),
        'vendorName' => paymentVoucherString($input, 'vendorName', 200, true),
        'paidTo' => paymentVoucherString($input, 'paidTo', 200, true),
        'bankName' => paymentVoucherString($input, 'bankName', 150, true),
        'accountNumber' => paymentVoucherString($input, 'accountNumber', 80, true),
        'requestAttachmentName' => $attachmentName,
        'requestAttachmentDataUrl' => $attachmentDataUrl,
        'items' => $items,
        'totalPaidAmount' => $totalPaidAmount,
    ];
    if ($action === 'CREATE') {
        $normalized['approvalTargetUserId'] = paymentVoucherString($input, 'approvalTargetUserId', 100);
        $normalized['approvalTargetRole'] = paymentVoucherString($input, 'approvalTargetRole', 30);
        $normalized['approvalTargetName'] = paymentVoucherString($input, 'approvalTargetName', 200);
    }
    return $normalized;
}

function sortPaymentVoucherHashValue(mixed $value): mixed
{
    if (!is_array($value)) return $value;
    $keys = array_keys($value);
    $isList = $keys === [] || $keys === range(0, count($keys) - 1);
    if (!$isList) ksort($value, SORT_STRING);
    foreach ($value as $key => $child) $value[$key] = sortPaymentVoucherHashValue($child);
    return $value;
}

function paymentVoucherFingerprint(array $voucher): string
{
    $json = json_encode(sortPaymentVoucherHashValue($voucher), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    return hash('sha256', $json);
}

function paymentVoucherRequestNumber(PDO $pdo, string $branchCode, string $requestDate): string
{
    $date = new DateTimeImmutable($requestDate);
    $suffix = $date->format('my');
    $query = $pdo->prepare(
        'SELECT request_number FROM payment_vouchers
         WHERE request_number LIKE :branch_pattern'
         . ($branchCode === 'JKT' ? ' OR request_number LIKE :legacy_pattern' : '')
    );
    $query->bindValue(':branch_pattern', 'OPS' . $branchCode . '-%-' . $suffix);
    if ($branchCode === 'JKT') $query->bindValue(':legacy_pattern', 'OPS-%-' . $suffix);
    $query->execute();
    $maxSequence = 0;
    foreach ($query->fetchAll(PDO::FETCH_COLUMN) as $number) {
        if (preg_match('/^OPS([A-Z0-9]+)-(\d+)-(\d{2})(\d{2})$/', (string) $number, $match)
            && $match[1] === $branchCode && $match[3] . $match[4] === $suffix) {
            $maxSequence = max($maxSequence, (int) $match[2]);
        } elseif ($branchCode === 'JKT'
            && preg_match('/^OPS-(\d+)-(\d{2})(\d{2})$/', (string) $number, $legacy)
            && $legacy[2] . $legacy[3] === $suffix) {
            $maxSequence = max($maxSequence, (int) $legacy[1]);
        }
    }
    return sprintf('OPS%s-%04d-%s', $branchCode, $maxSequence + 1, $suffix);
}

function validatePaymentVoucherJobs(PDO $pdo, array $items, int $branchId, string $branchCode): void
{
    $query = $pdo->prepare(
        'SELECT vc.job_id, i.created_by_branch_id, i.created_by_branch
         FROM vessel_calls vc LEFT JOIN inquiries i ON i.job_id = vc.job_id
         WHERE vc.job_id = :job_id LIMIT 1'
    );
    foreach ($items as $item) {
        $query->execute(['job_id' => $item['jobNumber']]);
        $job = $query->fetch();
        if (!$job) {
            throw new PaymentVoucherWriteException('Job vendor pada payment request tidak ditemukan.', 400);
        }
        if (!empty($job['created_by_branch_id'])) {
            $sameBranch = (int) $job['created_by_branch_id'] === $branchId;
        } else {
            $jobBranchId = branchIdFromValue((string) ($job['created_by_branch'] ?? ''));
            $sameBranch = $jobBranchId !== null && (int) $jobBranchId === $branchId;
        }
        if (!$sameBranch) {
            throw new PaymentVoucherWriteException('Pembayaran vendor harus menggunakan Job dari branch pemilik payment request.', 403);
        }
    }
}

function requirePaymentVoucherRevision(PDO $pdo, string $expectedRevision): void
{
    if (!hash_equals(applicationStateRevision($pdo), $expectedRevision)) {
        throw new PaymentVoucherWriteException('Data aplikasi berubah sejak halaman dibuka. Muat ulang data sebelum menyimpan voucher.', 409);
    }
}

function nextPaymentVoucherRevision(string $revision): string
{
    $digits = str_split($revision);
    for ($index = count($digits) - 1; $index >= 0; $index--) {
        if ($digits[$index] !== '9') {
            $digits[$index] = (string) ((int) $digits[$index] + 1);
            return implode('', $digits);
        }
        $digits[$index] = '0';
    }
    return '1' . implode('', $digits);
}

function requireIdempotentPaymentVoucherRevision(PDO $pdo, string $expectedRevision): string
{
    $currentRevision = applicationStateRevision($pdo);
    if (!hash_equals($currentRevision, $expectedRevision)
        && !hash_equals($currentRevision, nextPaymentVoucherRevision($expectedRevision))) {
        throw new PaymentVoucherWriteException(
            'Request Payment mungkin sudah tersimpan, tetapi data aplikasi lain juga berubah. Muat ulang dan periksa History sebelum mencoba lagi.',
            409,
        );
    }
    return $currentRevision;
}

function validatePaymentVoucherVendor(PDO $pdo, string $vendorPartnerId): void
{
    if ($vendorPartnerId === '') return;
    $vendorQuery = $pdo->prepare('SELECT id FROM vendor_partners WHERE id = :id LIMIT 1');
    $vendorQuery->execute(['id' => $vendorPartnerId]);
    if (!$vendorQuery->fetchColumn()) {
        throw new PaymentVoucherWriteException('Vendor master tidak ditemukan. Muat ulang pilihan vendor.', 400);
    }
}

function paymentVoucherAuditRow(PDO $pdo, string $voucherId): ?array
{
    $query = $pdo->prepare(
        'SELECT id, logged_at, actor_id, actor_name, actor_role, action, entity, entity_id, description
         FROM audit_logs WHERE entity = \'PAYMENT_VOUCHER\' AND entity_id = :id
         ORDER BY logged_at DESC, id DESC LIMIT 1'
    );
    $query->execute(['id' => $voucherId]);
    $row = $query->fetch();
    if (!$row) return null;
    return [
        'id' => $row['id'],
        'timestamp' => appDateTime($row['logged_at']),
        'actorId' => $row['actor_id'],
        'actorName' => $row['actor_name'],
        'role' => $row['actor_role'],
        'action' => $row['action'],
        'entity' => $row['entity'],
        'entityId' => $row['entity_id'],
        'description' => $row['description'],
    ];
}

function paymentVoucherResponse(PDO $pdo, string $voucherId): array
{
    $query = $pdo->prepare(
        'SELECT id, request_number, status, request_date, requested_payment_date, created_at,
                branch_name, branch_id, manager_note, reviewed_by, reviewed_at
         FROM payment_vouchers WHERE id = :id LIMIT 1'
    );
    $query->execute(['id' => $voucherId]);
    $row = $query->fetch();
    if (!$row) throw new RuntimeException('Payment Voucher tersimpan tetapi tidak dapat dibaca kembali.');
    return [
        'id' => $row['id'],
        'requestNumber' => $row['request_number'],
        'status' => $row['status'],
        'requestDate' => $row['request_date'],
        'requestedPaymentDate' => $row['requested_payment_date'],
        'createdAt' => appDateTime($row['created_at']),
        'branchName' => branchCodeFromId($row['branch_id'], $row['branch_name']),
        'branchId' => branchDisplayId($row['branch_id']),
        'managerNote' => $row['manager_note'] ?? '',
        'reviewedBy' => $row['reviewed_by'] ?? '',
        'reviewedAt' => !empty($row['reviewed_at']) ? appDateTime($row['reviewed_at']) : '',
    ];
}

$pdo = null;
$lockAcquired = false;
try {
    requireMethod('POST');
    $actor = requireAuthenticatedUser();
    requireCsrfToken();
    if (!in_array($actor['role'] ?? '', ['FDA', 'FINANCE'], true)) {
        throw new PaymentVoucherWriteException('Hanya user FDA atau Finance yang dapat membuat atau mengubah Request Payment.', 403);
    }
    $body = requestJson();
    $action = strtoupper(trim((string) ($body['action'] ?? '')));
    $id = trim((string) ($body['id'] ?? ''));
    $revision = $body['revision'] ?? null;
    $input = $body['voucher'] ?? null;
    if (!in_array($action, ['CREATE', 'UPDATE'], true)
        || !preg_match('/^[A-Za-z0-9._:-]{1,100}$/', $id)
        || !is_string($revision)
        || !preg_match('/^\d+$/', $revision)
        || !is_array($input)) {
        throw new PaymentVoucherWriteException('Data Request Payment tidak valid.', 400);
    }
    $voucher = normalizePaymentVoucherInput($input, $action);
    $fingerprint = paymentVoucherFingerprint($voucher);

    $pdo = db();
    $requiredVoucherColumns = [
        'id', 'request_number', 'request_date', 'currency', 'exchange_rate_usd_to_idr', 'exchange_rate_date',
        'requested_payment_date', 'job_info', 'request_by', 'request_by_user_id', 'vendor_partner_id',
        'vendor_name', 'paid_to', 'bank_name', 'account_number', 'total_paid_amount', 'status',
        'approval_target_role', 'approval_target_user_id', 'approval_target_name', 'manager_note',
        'reviewed_by', 'reviewed_at', 'request_attachment_name', 'request_attachment_data_url',
        'submission_hash', 'created_at',
    ];
    $voucherColumns = tableColumns($pdo, 'payment_vouchers') ?? [];
    $missingVoucherColumns = array_diff($requiredVoucherColumns, $voucherColumns);
    if ($missingVoucherColumns) {
        throw new PaymentVoucherWriteException(
            'Database belum siap untuk endpoint Request Payment. Terapkan database/migrations/20261221_add_payment_voucher_write_support.sql.',
            503,
        );
    }
    $requiredItemColumns = [
        'id', 'voucher_id', 'line_no', 'job_number', 'document_type', 'document_number', 'customer_name',
        'item_service', 'category', 'tariff_type', 'price', 'quantity', 'unit', 'remarks', 'amount',
        'vat_applied', 'vat_rate', 'vat_amount', 'total', 'pph23_applied', 'pph_rate', 'pph_manual',
        'pph23_amount', 'paid_amount',
    ];
    $itemColumns = tableColumns($pdo, 'payment_voucher_items') ?? [];
    if (array_diff($requiredItemColumns, $itemColumns)) {
        throw new PaymentVoucherWriteException('Skema payment_voucher_items belum lengkap. Terapkan migrasi item voucher yang berlaku.', 503);
    }

    $userQuery = $pdo->prepare(
        'SELECT id, name, role, status, branch_id FROM users WHERE id = :id LIMIT 1'
    );
    $userQuery->execute(['id' => $actor['id'] ?? '']);
    $user = $userQuery->fetch();
    if (!$user || $user['status'] !== 'ACTIVE' || $user['role'] !== ($actor['role'] ?? '')) {
        throw new PaymentVoucherWriteException('Akun tidak aktif atau sesi sudah berubah. Login kembali.', 401);
    }
    if (empty($user['branch_id'])) {
        throw new PaymentVoucherWriteException('Akun Finance/FDA belum memiliki branch aktif.', 403);
    }
    $branchQuery = $pdo->prepare('SELECT code FROM branches WHERE id = :id AND is_active = 1 LIMIT 1');
    $branchQuery->execute(['id' => $user['branch_id']]);
    $branchCode = strtoupper(trim((string) $branchQuery->fetchColumn()));
    if (!preg_match('/^[A-Z0-9]{2,10}$/', $branchCode)) {
        throw new PaymentVoucherWriteException('Branch Finance/FDA tidak aktif atau tidak valid.', 403);
    }
    $branchId = (int) $user['branch_id'];

    $lock = $pdo->query("SELECT GET_LOCK('maritimport_app_state', 10)")->fetchColumn();
    if ((int) $lock !== 1) {
        throw new PaymentVoucherWriteException('Database sedang memproses perubahan lain. Coba lagi sebentar.', 503);
    }
    $lockAcquired = true;
    $pdo->beginTransaction();
    if ($voucher['jobInfo'] === 'JOB_VESSEL') {
        validatePaymentVoucherJobs($pdo, $voucher['items'], $branchId, $branchCode);
    }

    $existingQuery = $pdo->prepare(
        'SELECT id, request_number, request_by_user_id, request_by, branch_id, branch_name, status, submission_hash
         FROM payment_vouchers WHERE id = :id FOR UPDATE'
    );
    $existingQuery->execute(['id' => $id]);
    $existing = $existingQuery->fetch();
    $now = gmdate('Y-m-d H:i:s');
    $isoNow = gmdate('Y-m-d\TH:i:s\Z');
    $auditLog = null;

    if ($action === 'CREATE') {
        if ($existing) {
            if ((string) ($existing['request_by_user_id'] ?? '') !== (string) $user['id']
                || !is_string($existing['submission_hash'])
                || !hash_equals($existing['submission_hash'], $fingerprint)) {
                throw new PaymentVoucherWriteException('Request ini pernah diproses dengan data berbeda. Muat ulang dan periksa History sebelum mencoba lagi.', 409);
            }
            $responseVoucher = paymentVoucherResponse($pdo, $id);
            $auditLog = paymentVoucherAuditRow($pdo, $id);
            $revision = requireIdempotentPaymentVoucherRevision($pdo, $revision);
            $pdo->commit();
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            $lockAcquired = false;
            jsonResponse(['ok' => true, 'revision' => $revision, 'voucher' => $responseVoucher, 'auditLog' => $auditLog, 'idempotent' => true]);
        }

        requirePaymentVoucherRevision($pdo, $revision);
        $vendorPartnerId = $voucher['vendorPartnerId'];
        validatePaymentVoucherVendor($pdo, $vendorPartnerId);
        $approvalTarget = ['role' => '', 'id' => '', 'name' => ''];
        $targetId = $voucher['approvalTargetUserId'];
        $targetRole = $voucher['approvalTargetRole'];
        $targetName = $voucher['approvalTargetName'];
        $hasTarget = $targetId !== '' || $targetRole !== '' || $targetName !== '';
        if (($user['role'] === 'FINANCE' && $voucher['jobInfo'] === 'OPERASIONAL' && !$hasTarget)
            || ($hasTarget && ($targetId === '' || $targetRole === '' || $targetName === ''))) {
            throw new PaymentVoucherWriteException('Pilih user tujuan approval yang valid sebelum mengirim voucher.', 400);
        }
        if ($hasTarget) {
            if (!in_array($targetRole, ['MANAGER_OPS', 'DIRECTOR'], true)) {
                throw new PaymentVoucherWriteException('Role tujuan approval tidak valid.', 400);
            }
            $targetQuery = $pdo->prepare('SELECT id, name, role, status, branch_id FROM users WHERE id = :id LIMIT 1');
            $targetQuery->execute(['id' => $targetId]);
            $targetUser = $targetQuery->fetch();
            if (!$targetUser || $targetUser['status'] !== 'ACTIVE'
                || $targetUser['role'] !== $targetRole
                || trim((string) $targetUser['name']) !== $targetName) {
                throw new PaymentVoucherWriteException('User approver harus aktif dan sesuai dengan role tujuan.', 400);
            }
            if ($targetRole === 'MANAGER_OPS' && (int) $targetUser['branch_id'] !== $branchId) {
                throw new PaymentVoucherWriteException('User Manager Branch harus berasal dari branch voucher.', 403);
            }
            $approvalTarget = ['role' => $targetRole, 'id' => $targetId, 'name' => $targetName];
        }
        if ($voucher['jobInfo'] === 'JOB_VESSEL') {
            validatePaymentVoucherJobs($pdo, $voucher['items'], $branchId, $branchCode);
        }
        $requestNumber = paymentVoucherRequestNumber($pdo, $branchCode, $voucher['requestDate']);
        $insertVoucher = $pdo->prepare(
            'INSERT INTO payment_vouchers (
                id, request_number, branch_name, branch_id, request_date, currency,
                exchange_rate_usd_to_idr, exchange_rate_date, requested_payment_date, job_info,
                request_by, request_by_user_id, vendor_partner_id, vendor_name, paid_to, bank_name,
                account_number, total_paid_amount, status, approval_target_role, approval_target_user_id,
                approval_target_name, request_attachment_name, request_attachment_data_url,
                submission_hash, created_at
            ) VALUES (
                :id, :request_number, :branch_name, :branch_id, :request_date, :currency,
                :exchange_rate, :exchange_rate_date, :requested_payment_date, :job_info,
                :request_by, :request_by_user_id, :vendor_partner_id, :vendor_name, :paid_to, :bank_name,
                :account_number, :total_paid_amount, \'PENDING_MANAGER\', :approval_target_role, :approval_target_user_id,
                :approval_target_name, :request_attachment_name, :request_attachment_data_url,
                :submission_hash, :created_at
            )'
        );
        $insertVoucher->execute([
            'id' => $id,
            'request_number' => $requestNumber,
            'branch_name' => $branchCode,
            'branch_id' => $branchId,
            'request_date' => $voucher['requestDate'],
            'currency' => $voucher['currency'],
            'exchange_rate' => $voucher['currency'] === 'USD' ? $voucher['exchangeRateUSDToIDR'] : null,
            'exchange_rate_date' => $voucher['exchangeRateDate'] !== '' ? $voucher['exchangeRateDate'] : null,
            'requested_payment_date' => $voucher['requestedPaymentDate'],
            'job_info' => $voucher['jobInfo'],
            'request_by' => $user['name'],
            'request_by_user_id' => $user['id'],
            'vendor_partner_id' => $vendorPartnerId !== '' ? $vendorPartnerId : null,
            'vendor_name' => $voucher['vendorName'],
            'paid_to' => $voucher['paidTo'],
            'bank_name' => $voucher['bankName'],
            'account_number' => $voucher['accountNumber'],
            'total_paid_amount' => $voucher['totalPaidAmount'],
            'approval_target_role' => $approvalTarget['role'] !== '' ? $approvalTarget['role'] : null,
            'approval_target_user_id' => $approvalTarget['id'] !== '' ? $approvalTarget['id'] : null,
            'approval_target_name' => $approvalTarget['name'] !== '' ? $approvalTarget['name'] : null,
            'request_attachment_name' => $voucher['requestAttachmentName'],
            'request_attachment_data_url' => $voucher['requestAttachmentDataUrl'] !== '' ? $voucher['requestAttachmentDataUrl'] : null,
            'submission_hash' => $fingerprint,
            'created_at' => $now,
        ]);
        $auditAction = 'CREATE';
        $auditDescription = 'Created payment voucher ' . $requestNumber;
    } else {
        if (!$existing) throw new PaymentVoucherWriteException('Payment Voucher tidak ditemukan.', 404);
        $isRequester = (string) ($existing['request_by_user_id'] ?? '') === (string) $user['id']
            || (empty($existing['request_by_user_id']) && trim((string) $existing['request_by']) === trim((string) $user['name']));
        $existingBranchId = (int) ($existing['branch_id'] ?? 0);
        if ($existingBranchId === 0) {
            $legacyBranchId = branchIdFromValue((string) ($existing['branch_name'] ?? ''));
            $existingBranchId = $legacyBranchId !== null ? (int) $legacyBranchId : 0;
        }
        if (!$isRequester || $existingBranchId !== $branchId) {
            throw new PaymentVoucherWriteException('Payment request hanya dapat diedit oleh pembuat pada branch pemiliknya.', 403);
        }
        if (!in_array($existing['status'], ['PENDING_MANAGER', 'REJECTED'], true)) {
            throw new PaymentVoucherWriteException('Voucher yang sudah disetujui atau dibayar tidak dapat diedit.', 409);
        }
        if ($existing['status'] === 'PENDING_MANAGER'
            && is_string($existing['submission_hash'])
            && hash_equals($existing['submission_hash'], $fingerprint)) {
            $responseVoucher = paymentVoucherResponse($pdo, $id);
            $auditLog = paymentVoucherAuditRow($pdo, $id);
            $revision = requireIdempotentPaymentVoucherRevision($pdo, $revision);
            $pdo->commit();
            $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
            $lockAcquired = false;
            jsonResponse(['ok' => true, 'revision' => $revision, 'voucher' => $responseVoucher, 'auditLog' => $auditLog, 'idempotent' => true]);
        }

        requirePaymentVoucherRevision($pdo, $revision);
        $vendorPartnerId = $voucher['vendorPartnerId'];
        validatePaymentVoucherVendor($pdo, $vendorPartnerId);
        if ($voucher['jobInfo'] === 'JOB_VESSEL') {
            validatePaymentVoucherJobs($pdo, $voucher['items'], $branchId, $branchCode);
        }
        $existingAttachment = $pdo->prepare(
            'SELECT request_attachment_name, request_attachment_data_url FROM payment_vouchers WHERE id = :id'
        );
        $existingAttachment->execute(['id' => $id]);
        $attachment = $existingAttachment->fetch();
        $attachmentChanged = (string) ($attachment['request_attachment_name'] ?? '') !== $voucher['requestAttachmentName']
            || (string) ($attachment['request_attachment_data_url'] ?? '') !== $voucher['requestAttachmentDataUrl'];
        if ($attachmentChanged && $existing['status'] !== 'REJECTED') {
            throw new PaymentVoucherWriteException('Lampiran hanya dapat diperbarui saat pembuat mengajukan ulang voucher yang ditolak.', 403);
        }

        $updateVoucher = $pdo->prepare(
            'UPDATE payment_vouchers SET
                request_date = :request_date, currency = :currency,
                exchange_rate_usd_to_idr = :exchange_rate, exchange_rate_date = :exchange_rate_date,
                requested_payment_date = :requested_payment_date, job_info = :job_info,
                vendor_partner_id = :vendor_partner_id, vendor_name = :vendor_name, paid_to = :paid_to,
                bank_name = :bank_name, account_number = :account_number,
                total_paid_amount = :total_paid_amount, request_attachment_name = :request_attachment_name,
                request_attachment_data_url = :request_attachment_data_url, submission_hash = :submission_hash,
                status = CASE WHEN status = \'REJECTED\' THEN \'PENDING_MANAGER\' ELSE status END,
                manager_note = CASE WHEN status = \'REJECTED\' THEN \'\' ELSE manager_note END,
                reviewed_by = CASE WHEN status = \'REJECTED\' THEN \'\' ELSE reviewed_by END,
                reviewed_at = CASE WHEN status = \'REJECTED\' THEN NULL ELSE reviewed_at END
             WHERE id = :id AND status IN (\'PENDING_MANAGER\', \'REJECTED\')'
        );
        $updateVoucher->execute([
            'request_date' => $voucher['requestDate'],
            'currency' => $voucher['currency'],
            'exchange_rate' => $voucher['currency'] === 'USD' ? $voucher['exchangeRateUSDToIDR'] : null,
            'exchange_rate_date' => $voucher['exchangeRateDate'] !== '' ? $voucher['exchangeRateDate'] : null,
            'requested_payment_date' => $voucher['requestedPaymentDate'],
            'job_info' => $voucher['jobInfo'],
            'vendor_partner_id' => $vendorPartnerId !== '' ? $vendorPartnerId : null,
            'vendor_name' => $voucher['vendorName'],
            'paid_to' => $voucher['paidTo'],
            'bank_name' => $voucher['bankName'],
            'account_number' => $voucher['accountNumber'],
            'total_paid_amount' => $voucher['totalPaidAmount'],
            'request_attachment_name' => $voucher['requestAttachmentName'],
            'request_attachment_data_url' => $voucher['requestAttachmentDataUrl'] !== '' ? $voucher['requestAttachmentDataUrl'] : null,
            'submission_hash' => $fingerprint,
            'id' => $id,
        ]);
        $deleteItems = $pdo->prepare('DELETE FROM payment_voucher_items WHERE voucher_id = :voucher_id');
        $deleteItems->execute(['voucher_id' => $id]);
        $auditAction = 'UPDATE';
        $auditDescription = 'Updated payment voucher ' . $existing['request_number'];
        $requestNumber = (string) $existing['request_number'];
    }

    $insertItem = $pdo->prepare(
        'INSERT INTO payment_voucher_items (
            id, voucher_id, line_no, job_number, document_type, document_number, customer_name,
            item_service, category, tariff_type, price, quantity, unit, remarks, amount,
            vat_applied, vat_rate, vat_amount, total, pph23_applied, pph_rate, pph_manual,
            pph23_amount, paid_amount
        ) VALUES (
            :id, :voucher_id, :line_no, :job_number, :document_type, :document_number, :customer_name,
            :item_service, :category, :tariff_type, :price, :quantity, :unit, :remarks, :amount,
            :vat_applied, :vat_rate, :vat_amount, :total, :pph23_applied, :pph_rate, :pph_manual,
            :pph23_amount, :paid_amount
        )'
    );
    foreach ($voucher['items'] as $index => $item) {
        $insertItem->execute([
            'id' => $item['id'],
            'voucher_id' => $id,
            'line_no' => $index + 1,
            'job_number' => $item['jobNumber'],
            'document_type' => $item['documentType'],
            'document_number' => $item['documentNumber'],
            'customer_name' => $item['customerName'],
            'item_service' => $item['itemService'],
            'category' => $item['category'],
            'tariff_type' => $item['tariffType'],
            'price' => $item['price'],
            'quantity' => $item['quantity'],
            'unit' => $item['unit'],
            'remarks' => $item['remarks'],
            'amount' => $item['amount'],
            'vat_applied' => $item['vatApplied'] ? 1 : 0,
            'vat_rate' => $item['vatRate'],
            'vat_amount' => $item['vatAmount'],
            'total' => $item['total'],
            'pph23_applied' => $item['pph23Applied'] ? 1 : 0,
            'pph_rate' => $item['pphRate'],
            'pph_manual' => $item['pphManual'] ? 1 : 0,
            'pph23_amount' => $item['pph23Amount'],
            'paid_amount' => $item['paidAmount'],
        ]);
    }

    $auditLogId = 'AUD-' . bin2hex(random_bytes(12));
    $auditQuery = $pdo->prepare(
        'INSERT INTO audit_logs (id, logged_at, actor_id, actor_name, actor_role, action, entity, entity_id, description)
         VALUES (:id, :logged_at, :actor_id, :actor_name, :actor_role, :action, \'PAYMENT_VOUCHER\', :entity_id, :description)'
    );
    $auditQuery->execute([
        'id' => $auditLogId,
        'logged_at' => $now,
        'actor_id' => $user['id'],
        'actor_name' => $user['name'],
        'actor_role' => $user['role'],
        'action' => $auditAction,
        'entity_id' => $id,
        'description' => $auditDescription,
    ]);
    $revision = advanceApplicationStateRevision($pdo);
    $pdo->commit();
    $responseVoucher = paymentVoucherResponse($pdo, $id);
    $auditLog = paymentVoucherAuditRow($pdo, $id);
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    $lockAcquired = false;
    jsonResponse(['ok' => true, 'revision' => $revision, 'voucher' => $responseVoucher, 'auditLog' => $auditLog]);
} catch (PaymentVoucherWriteException $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    jsonResponse(['error' => $error->getMessage()], $error->getCode() ?: 400);
} catch (PDOException $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('MaritimPort payment voucher write database error: ' . $error->getMessage());
    jsonResponse(['error' => 'Payment Voucher database operation failed'], 500);
} catch (Throwable $error) {
    if ($pdo instanceof PDO && $pdo->inTransaction()) $pdo->rollBack();
    if ($lockAcquired && $pdo instanceof PDO) $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('MaritimPort payment voucher write error: ' . $error->getMessage());
    jsonResponse(['error' => 'Payment Voucher write failed'], 500);
}
