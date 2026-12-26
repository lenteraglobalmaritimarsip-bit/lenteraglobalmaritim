<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';
global $config;

requireMethod('POST');
$actor = requireAuthenticatedUser();
requireCsrfToken();

if (($actor['role'] ?? '') !== 'ADMIN') {
    jsonResponse(['error' => 'Hanya Admin yang dapat mengubah master data.'], 403);
}

$body = requestJson();
$entity = strtolower(trim((string) ($body['entity'] ?? '')));
$action = strtoupper(trim((string) ($body['action'] ?? '')));
$revision = trim((string) ($body['revision'] ?? ''));
$record = $body['record'] ?? null;
$records = $body['records'] ?? null;
$recordId = trim((string) ($body['recordId'] ?? ''));

$allowedEntities = [
    'user', 'customer', 'vessel', 'zone', 'fix_tariff', 'expense',
    'vendor_partner', 'bank_account', 'cash_adjustment', 'chart_account',
];
if (!in_array($entity, $allowedEntities, true)) jsonResponse(['error' => 'Entity master tidak valid.'], 400);
if (!in_array($action, ['CREATE', 'UPDATE', 'DELETE', 'CREATE_BULK'], true)) jsonResponse(['error' => 'Aksi master tidak valid.'], 400);
if ($revision === '') jsonResponse(['error' => 'Revisi database diperlukan.'], 400);

if (in_array($action, ['CREATE', 'UPDATE'], true) && !is_array($record)) {
    jsonResponse(['error' => 'Record master tidak valid.'], 400);
}
if ($action === 'CREATE_BULK' && (!is_array($records) || $records === [])) {
    jsonResponse(['error' => 'Daftar record master tidak valid.'], 400);
}
if (in_array($action, ['UPDATE', 'DELETE'], true) && $recordId === '') {
    jsonResponse(['error' => 'ID record master diperlukan.'], 400);
}

$pdo = db();
$lock = $pdo->query("SELECT GET_LOCK('maritimport_app_state', 10)")->fetchColumn();
if ((int) $lock !== 1) jsonResponse(['error' => 'Database sedang sibuk. Coba lagi beberapa saat.'], 503);

$pdo->beginTransaction();
try {
    $currentRevision = applicationStateRevision($pdo);
    if (!hash_equals($currentRevision, $revision)) {
        $pdo->rollBack();
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'Data aplikasi berubah oleh pengguna lain. Muat ulang sebelum menyimpan.', 'code' => 'REVISION_CONFLICT'], 409);
    }

    $delete = function (string $table, string $column, string $id) use ($pdo): void {
        $query = $pdo->prepare("DELETE FROM `{$table}` WHERE `{$column}` = :id");
        $query->execute(['id' => $id]);
    };
    $upsert = function (string $table, array $columns, array $values) use ($pdo): void {
        $insertColumns = array_keys($columns);
        $placeholders = implode(', ', array_map(static fn (string $column): string => ':' . $column, $insertColumns));
        $updateColumns = array_values(array_filter(
            $insertColumns,
            static fn (string $column): bool => $column !== 'id',
        ));
        $sql = 'INSERT INTO `' . $table . '` (`' . implode('`, `', $insertColumns) . '`) '
            . 'VALUES (' . $placeholders . ') '
            . 'ON DUPLICATE KEY UPDATE '
            . implode(', ', array_map(static fn (string $column): string => '`' . $column . '` = VALUES(`' . $column . '`)', $updateColumns));
        $query = $pdo->prepare($sql);
        $query->execute($values);
    };

    $auditAction = $action === 'CREATE_BULK' ? 'CREATE_BULK' : $action;
    $auditEntity = strtoupper($entity);
    $auditId = '';
    $auditDescription = $auditAction . ' ' . $auditEntity;

    if ($action === 'DELETE') {
        switch ($entity) {
            case 'customer': $delete('customers', 'id', $recordId); break;
            case 'vessel': $delete('vessels', 'id', $recordId); break;
            case 'zone': $delete('zones', 'id', $recordId); break;
            case 'fix_tariff': $delete('fix_tariffs', 'id', $recordId); break;
            case 'expense': $delete('expenses_items', 'id', $recordId); break;
            case 'vendor_partner': $delete('vendor_partners', 'id', $recordId); break;
            case 'bank_account': $delete('bank_accounts', 'id', $recordId); break;
            case 'chart_account': $delete('chart_of_accounts', 'id', $recordId); break;
            case 'cash_adjustment': $delete('cash_balance_adjustments', 'id', $recordId); break;
            case 'user':
                $delete('users', 'id', $recordId);
                break;
        }
        $auditDescription = 'Deleted ' . $auditEntity . ' ' . $recordId;
        $auditId = $recordId;
    } elseif ($action === 'CREATE_BULK') {
        foreach ($records as $item) {
            if (!is_array($item) || !isset($item['id'])) continue;
            switch ($entity) {
                case 'fix_tariff':
                    $upsert('fix_tariffs', [
                        'id' => 'id', 'port_id' => 'port_id', 'port_name' => 'port_name',
                        'service_name' => 'service_name', 'cost_category' => 'cost_category',
                        'grt_min' => 'grt_min', 'grt_max' => 'grt_max', 'dwt' => 'dwt',
                        'calculation_basis' => 'calculation_basis', 'tariff_type' => 'tariff_type',
                        'rate_idr' => 'rate_idr', 'rate_usd' => 'rate_usd', 'remarks' => 'remarks',
                    ], [
                        'id' => (string) $item['id'], 'port_id' => (string) ($item['portId'] ?? ''),
                        'port_name' => (string) ($item['portName'] ?? ''),
                        'service_name' => (string) ($item['serviceName'] ?? ''),
                        'cost_category' => $item['costCategory'] ?? null,
                        'grt_min' => isset($item['grtMin']) ? (int) $item['grtMin'] : null,
                        'grt_max' => isset($item['grtMax']) ? (int) $item['grtMax'] : null,
                        'dwt' => isset($item['dwt']) ? (int) $item['dwt'] : null,
                        'calculation_basis' => (string) ($item['calculationBasis'] ?? 'LUMP_SUM'),
                        'tariff_type' => $item['tariffType'] ?? null,
                        'rate_idr' => $item['rateIDR'] ?? null, 'rate_usd' => $item['rateUSD'] ?? null,
                        'remarks' => $item['remarks'] ?? null,
                    ]);
                    break;
                case 'expense':
                    $upsert('expenses_items', [
                        'id' => 'id', 'port_id' => 'port_id', 'port_name' => 'port_name',
                        'code' => 'code', 'category' => 'category', 'name' => 'name',
                        'rate_idr' => 'rate_idr', 'rate_usd' => 'rate_usd',
                        'calculation_type' => 'calculation_type', 'remarks' => 'remarks',
                    ], [
                        'id' => (string) $item['id'], 'port_id' => ($item['portId'] ?? '') !== '' ? (string) $item['portId'] : null,
                        'port_name' => $item['portName'] ?? null, 'code' => (string) ($item['code'] ?? ''),
                        'category' => (string) ($item['category'] ?? ''), 'name' => (string) ($item['name'] ?? ''),
                        'rate_idr' => $item['rateIDR'] ?? null, 'rate_usd' => $item['rateUSD'] ?? null,
                        'calculation_type' => $item['calculationType'] ?? null, 'remarks' => $item['remarks'] ?? null,
                    ]);
                    break;
            }
        }
        $auditDescription = 'Imported ' . count($records) . ' ' . $auditEntity . ' records';
    } else {
        $id = $action === 'CREATE' ? (string) ($record['id'] ?? '') : $recordId;
        if ($id === '') jsonResponse(['error' => 'ID record master diperlukan.'], 400);
        $auditId = $id;

        switch ($entity) {
            case 'user':
                $existingHash = null;
                $existing = $pdo->prepare('SELECT password_hash FROM users WHERE id = :id LIMIT 1');
                $existing->execute(['id' => $id]);
                $existingValue = $existing->fetchColumn();
                if (is_string($existingValue)) $existingHash = $existingValue;
                $passwordHash = $existingHash;
                if (!empty($record['password'])) {
                    $passwordHash = password_hash((string) $record['password'], PASSWORD_DEFAULT);
                }
                $upsert('users', [
                    'id' => 'id', 'name' => 'name', 'email' => 'email', 'username' => 'username',
                    'password_hash' => 'password_hash', 'role' => 'role', 'department' => 'department',
                    'branch_name' => 'branch_name', 'branch_id' => 'branch_id', 'position' => 'position',
                    'phone' => 'phone', 'status' => 'status',
                ], [
                    'id' => $id, 'name' => (string) ($record['name'] ?? ''),
                    'email' => (string) ($record['email'] ?? ''), 'username' => $record['username'] ?? null,
                    'password_hash' => $passwordHash, 'role' => (string) ($record['role'] ?? 'SALES'),
                    'department' => (string) ($record['department'] ?? ''),
                    'branch_name' => $record['branch'] ?? null, 'branch_id' => $record['branchId'] ?? null,
                    'position' => $record['position'] ?? null, 'phone' => $record['phone'] ?? null,
                    'status' => (string) ($record['status'] ?? 'ACTIVE'),
                ]);
                break;
            case 'customer':
                $upsert('customers', [
                    'id' => 'id', 'code' => 'code', 'company_name' => 'company_name',
                    'country' => 'country', 'customer_type' => 'customer_type',
                    'contact_person' => 'contact_person', 'email' => 'email', 'phone' => 'phone',
                    'address' => 'address', 'credit_term_days' => 'credit_term_days',
                ], [
                    'id' => $id, 'code' => (string) ($record['code'] ?? ''),
                    'company_name' => (string) ($record['companyName'] ?? ''),
                    'country' => (string) ($record['country'] ?? ''),
                    'customer_type' => (string) ($record['type'] ?? 'PRINCIPAL'),
                    'contact_person' => (string) ($record['contactPerson'] ?? ''),
                    'email' => (string) ($record['email'] ?? ''),
                    'phone' => (string) ($record['phone'] ?? ''),
                    'address' => (string) ($record['address'] ?? ''),
                    'credit_term_days' => (int) ($record['creditTermDays'] ?? 30),
                ]);
                break;
            case 'vessel':
                $upsert('vessels', [
                    'id' => 'id', 'name' => 'name', 'imo_number' => 'imo_number', 'flag' => 'flag',
                    'vessel_type' => 'vessel_type', 'grt' => 'grt', 'nrt' => 'nrt', 'dwt' => 'dwt',
                    'loa' => 'loa', 'beam' => 'beam', 'year_built' => 'year_built',
                ], [
                    'id' => $id, 'name' => (string) ($record['name'] ?? ''),
                    'imo_number' => (string) ($record['imoNumber'] ?? ''), 'flag' => (string) ($record['flag'] ?? ''),
                    'vessel_type' => (string) ($record['vesselType'] ?? 'GENERAL CARGO'),
                    'grt' => (float) ($record['grt'] ?? 0), 'nrt' => (float) ($record['nrt'] ?? 0),
                    'dwt' => (float) ($record['dwt'] ?? 0), 'loa' => (float) ($record['loa'] ?? 0),
                    'beam' => (float) ($record['beam'] ?? 0),
                    'year_built' => !empty($record['yearBuilt']) ? (int) $record['yearBuilt'] : null,
                ]);
                break;
            case 'zone':
                $upsert('zones', [
                    'id' => 'id', 'port_id' => 'port_id', 'zone_code' => 'zone_code',
                    'zone_name' => 'zone_name', 'zone_type' => 'zone_type',
                    'max_draft_meters' => 'max_draft_meters', 'description' => 'description',
                ], [
                    'id' => $id, 'port_id' => (string) ($record['portId'] ?? ''),
                    'zone_code' => (string) ($record['zoneCode'] ?? ''),
                    'zone_name' => (string) ($record['zoneName'] ?? ''),
                    'zone_type' => (string) ($record['type'] ?? 'BERTH'),
                    'max_draft_meters' => (float) ($record['maxDraftMeters'] ?? 0),
                    'description' => $record['description'] ?? null,
                ]);
                break;
            case 'fix_tariff':
                $upsert('fix_tariffs', [
                    'id' => 'id', 'port_id' => 'port_id', 'port_name' => 'port_name',
                    'service_name' => 'service_name', 'cost_category' => 'cost_category',
                    'grt_min' => 'grt_min', 'grt_max' => 'grt_max', 'dwt' => 'dwt',
                    'calculation_basis' => 'calculation_basis', 'tariff_type' => 'tariff_type',
                    'rate_idr' => 'rate_idr', 'rate_usd' => 'rate_usd', 'remarks' => 'remarks',
                ], [
                    'id' => $id, 'port_id' => (string) ($record['portId'] ?? ''),
                    'port_name' => (string) ($record['portName'] ?? ''),
                    'service_name' => (string) ($record['serviceName'] ?? ''),
                    'cost_category' => $record['costCategory'] ?? null,
                    'grt_min' => isset($record['grtMin']) ? (int) $record['grtMin'] : null,
                    'grt_max' => isset($record['grtMax']) ? (int) $record['grtMax'] : null,
                    'dwt' => isset($record['dwt']) ? (int) $record['dwt'] : null,
                    'calculation_basis' => (string) ($record['calculationBasis'] ?? 'LUMP_SUM'),
                    'tariff_type' => $record['tariffType'] ?? null,
                    'rate_idr' => $record['rateIDR'] ?? null, 'rate_usd' => $record['rateUSD'] ?? null,
                    'remarks' => $record['remarks'] ?? null,
                ]);
                break;
            case 'expense':
                $upsert('expenses_items', [
                    'id' => 'id', 'port_id' => 'port_id', 'port_name' => 'port_name',
                    'code' => 'code', 'category' => 'category', 'name' => 'name',
                    'rate_idr' => 'rate_idr', 'rate_usd' => 'rate_usd',
                    'calculation_type' => 'calculation_type', 'remarks' => 'remarks',
                ], [
                    'id' => $id, 'port_id' => ($record['portId'] ?? '') !== '' ? (string) $record['portId'] : null,
                    'port_name' => $record['portName'] ?? null, 'code' => (string) ($record['code'] ?? ''),
                    'category' => (string) ($record['category'] ?? ''), 'name' => (string) ($record['name'] ?? ''),
                    'rate_idr' => $record['rateIDR'] ?? null, 'rate_usd' => $record['rateUSD'] ?? null,
                    'calculation_type' => $record['calculationType'] ?? null, 'remarks' => $record['remarks'] ?? null,
                ]);
                break;
            case 'vendor_partner':
                $upsert('vendor_partners', [
                    'id' => 'id', 'vendor_name' => 'vendor_name', 'bank_name' => 'bank_name',
                    'pic_name' => 'pic_name', 'address' => 'address', 'phone' => 'phone',
                    'paid_name' => 'paid_name', 'account_number' => 'account_number',
                ], [
                    'id' => $id, 'vendor_name' => (string) ($record['vendorName'] ?? ''),
                    'bank_name' => $record['bankName'] ?? null, 'pic_name' => $record['picName'] ?? null,
                    'address' => $record['address'] ?? null, 'phone' => $record['phone'] ?? null,
                    'paid_name' => $record['paidName'] ?? null, 'account_number' => $record['accountNumber'] ?? null,
                ]);
                break;
            case 'bank_account':
                $upsert('bank_accounts', [
                    'id' => 'id', 'bank_name' => 'bank_name', 'account_name' => 'account_name',
                    'branch' => 'branch', 'account_number' => 'account_number', 'coa_id' => 'coa_id',
                    'branch_name' => 'branch_name', 'branch_id' => 'branch_id', 'currency' => 'currency',
                ], [
                    'id' => $id, 'bank_name' => (string) ($record['bankName'] ?? ''),
                    'account_name' => (string) ($record['accountName'] ?? ''),
                    'branch' => $record['branch'] ?? null, 'account_number' => (string) ($record['accountNumber'] ?? ''),
                    'coa_id' => $record['coaId'] ?? null, 'branch_name' => (string) ($record['branchName'] ?? ''),
                    'branch_id' => $record['branchId'] ?? null, 'currency' => (string) ($record['currency'] ?? 'IDR'),
                ]);
                break;
            case 'chart_account':
                $upsert('chart_of_accounts', [
                    'id' => 'id', 'code' => 'code', 'account_desc' => 'account_desc',
                    'account_group' => 'account_group', 'is_active' => 'is_active',
                ], [
                    'id' => $id, 'code' => trim((string) ($record['code'] ?? '')),
                    'account_desc' => trim((string) ($record['accountDesc'] ?? '')),
                    'account_group' => trim((string) ($record['accountGroup'] ?? '')),
                    'is_active' => !empty($record['isActive']) ? 1 : 0,
                ]);
                break;
            case 'cash_adjustment':
                $upsert('cash_balance_adjustments', [
                    'id' => 'id', 'bank_account_id' => 'bank_account_id', 'branch_name' => 'branch_name',
                    'branch_id' => 'branch_id', 'bank_name' => 'bank_name', 'account_number' => 'account_number',
                    'currency' => 'currency', 'amount' => 'amount', 'effective_date' => 'effective_date',
                    'reason' => 'reason', 'created_by' => 'created_by', 'created_at' => 'created_at',
                ], [
                    'id' => $id, 'bank_account_id' => (string) ($record['bankAccountId'] ?? ''),
                    'branch_name' => (string) ($record['branchName'] ?? ''),
                    'branch_id' => $record['branchId'] ?? null, 'bank_name' => (string) ($record['bankName'] ?? ''),
                    'account_number' => (string) ($record['accountNumber'] ?? ''),
                    'currency' => (string) ($record['currency'] ?? 'IDR'), 'amount' => (float) ($record['amount'] ?? 0),
                    'effective_date' => (string) ($record['effectiveDate'] ?? ''),
                    'reason' => (string) ($record['reason'] ?? ''),
                    'created_by' => (string) ($record['createdBy'] ?? ($actor['name'] ?? '')),
                    'created_at' => (string) ($record['createdAt'] ?? gmdate('Y-m-d\TH:i:s\Z')),
                ]);
                break;
        }
        $auditDescription = $auditAction . ' ' . $auditEntity . ' ' . $id;
    }

    $audit = $pdo->prepare(
        'INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity, entity_id, description) '
        . 'VALUES (:id, :actor_id, :actor_name, :actor_role, :action, :entity, :entity_id, :description)'
    );
    $audit->execute([
        'id' => 'AUD-' . bin2hex(random_bytes(12)),
        'actor_id' => $actor['id'] ?? null,
        'actor_name' => $actor['name'] ?? 'Admin',
        'actor_role' => 'ADMIN',
        'action' => $auditAction,
        'entity' => $auditEntity,
        'entity_id' => $auditId,
        'description' => $auditDescription,
    ]);

    $newRevision = advanceApplicationStateRevision($pdo);
    $pdo->commit();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    jsonResponse(['ok' => true, 'revision' => $newRevision]);
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('Master data write error: ' . $error->getMessage());
    jsonResponse(['error' => 'Operasi master data gagal disimpan.', 'details' => $config['debug'] ? $error->getMessage() : null], 500);
}
