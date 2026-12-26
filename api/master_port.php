<?php

declare(strict_types=1);

require __DIR__ . '/bootstrap.php';

requireMethod('POST');
$actor = requireAuthenticatedUser();
requireCsrfToken();

if (($actor['role'] ?? '') !== 'ADMIN') {
    jsonResponse(['error' => 'Hanya Admin yang dapat mengubah master Port.'], 403);
}

$body = requestJson();
$action = strtoupper(trim((string) ($body['action'] ?? '')));
$revision = trim((string) ($body['revision'] ?? ''));
$port = $body['port'] ?? null;
$portId = trim((string) ($body['portId'] ?? ''));

if (!in_array($action, ['CREATE', 'UPDATE', 'DELETE'], true)) {
    jsonResponse(['error' => 'Aksi master Port tidak valid.'], 400);
}
if ($revision === '') {
    jsonResponse(['error' => 'Revisi database diperlukan.'], 400);
}
if ($action !== 'DELETE' && !is_array($port)) {
    jsonResponse(['error' => 'Data Port tidak valid.'], 400);
}
if ($action !== 'CREATE' && $portId === '') {
    jsonResponse(['error' => 'ID Port diperlukan.'], 400);
}

$pdo = db();
$lock = $pdo->query("SELECT GET_LOCK('maritimport_app_state', 10)")->fetchColumn();
if ((int) $lock !== 1) {
    jsonResponse(['error' => 'Database sedang sibuk. Coba lagi beberapa saat.'], 503);
}

try {
    $pdo->beginTransaction();
    $currentRevision = applicationStateRevision($pdo);
    if (!hash_equals($currentRevision, $revision)) {
        $pdo->rollBack();
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['error' => 'Data aplikasi berubah oleh pengguna lain. Muat ulang sebelum menyimpan.', 'code' => 'REVISION_CONFLICT'], 409);
    }

    if ($action === 'DELETE') {
        $existing = $pdo->prepare('SELECT id, code, name FROM ports WHERE id = :id LIMIT 1');
        $existing->execute(['id' => $portId]);
        $existingPort = $existing->fetch();
        if (!$existingPort) {
            throw new RuntimeException('Port tidak ditemukan.');
        }

        $pdo->prepare('UPDATE expenses_items SET port_id = NULL WHERE port_id = :id')->execute(['id' => $portId]);
        $pdo->prepare('DELETE FROM ports WHERE id = :id')->execute(['id' => $portId]);

        $auditId = 'AUD-' . bin2hex(random_bytes(12));
        $audit = $pdo->prepare(
            'INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity, entity_id, description) '
            . 'VALUES (:id, :actor_id, :actor_name, :actor_role, :action, :entity, :entity_id, :description)'
        );
        $audit->execute([
            'id' => $auditId,
            'actor_id' => $actor['id'] ?? null,
            'actor_name' => $actor['name'] ?? 'Admin',
            'actor_role' => 'ADMIN',
            'action' => 'DELETE',
            'entity' => 'PORT',
            'entity_id' => $portId,
            'description' => 'Deleted port ' . $existingPort['name'],
        ]);
        $newRevision = advanceApplicationStateRevision($pdo);
        $pdo->commit();
        $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
        jsonResponse(['ok' => true, 'revision' => $newRevision]);
    }

    $code = strtoupper(trim((string) ($port['code'] ?? '')));
    $name = trim((string) ($port['name'] ?? ''));
    $country = trim((string) ($port['country'] ?? ''));
    $channelDepth = max(0, (int) round((float) ($port['channelDepthMeters'] ?? 0)));
    $tideRestriction = trim((string) ($port['tideRestriction'] ?? ''));
    $operatingHours = trim((string) ($port['operatingHours'] ?? ''));

    if ($code === '' || $name === '') {
        throw new InvalidArgumentException('Kode dan nama pelabuhan wajib diisi.');
    }

    $duplicateCode = $pdo->prepare('SELECT id FROM ports WHERE code = :code AND id <> :id LIMIT 1');
    $duplicateCode->execute(['code' => $code, 'id' => $action === 'CREATE' ? '' : $portId]);
    if ($duplicateCode->fetch()) {
        throw new InvalidArgumentException('Kode Port / UN/LOCODE sudah digunakan.');
    }

    $duplicateName = $pdo->prepare('SELECT id FROM ports WHERE name = :name AND id <> :id LIMIT 1');
    $duplicateName->execute(['name' => $name, 'id' => $action === 'CREATE' ? '' : $portId]);
    if ($duplicateName->fetch()) {
        throw new InvalidArgumentException('Nama pelabuhan sudah digunakan.');
    }

    $id = $action === 'CREATE'
        ? trim((string) ($port['id'] ?? ''))
        : $portId;
    if ($id === '') {
        throw new InvalidArgumentException('ID Port tidak valid.');
    }

    $upsert = $pdo->prepare(
        'INSERT INTO ports (id, code, name, country, channel_depth_meters, tide_restriction, operating_hours) '
        . 'VALUES (:id, :code, :name, :country, :channel_depth, :tide_restriction, :operating_hours) '
        . 'ON DUPLICATE KEY UPDATE code = VALUES(code), name = VALUES(name), country = VALUES(country), '
        . 'channel_depth_meters = VALUES(channel_depth_meters), tide_restriction = VALUES(tide_restriction), '
        . 'operating_hours = VALUES(operating_hours)'
    );
    $upsert->execute([
        'id' => $id,
        'code' => $code,
        'name' => $name,
        'country' => $country,
        'channel_depth' => $channelDepth,
        'tide_restriction' => $tideRestriction !== '' ? $tideRestriction : null,
        'operating_hours' => $operatingHours !== '' ? $operatingHours : null,
    ]);

    $auditId = 'AUD-' . bin2hex(random_bytes(12));
    $audit = $pdo->prepare(
        'INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, entity, entity_id, description) '
        . 'VALUES (:id, :actor_id, :actor_name, :actor_role, :action, :entity, :entity_id, :description)'
    );
    $audit->execute([
        'id' => $auditId,
        'actor_id' => $actor['id'] ?? null,
        'actor_name' => $actor['name'] ?? 'Admin',
        'actor_role' => 'ADMIN',
        'action' => $action === 'CREATE' ? 'CREATE' : 'UPDATE',
        'entity' => 'PORT',
        'entity_id' => $id,
        'description' => ($action === 'CREATE' ? 'Created port ' : 'Updated port ') . $name,
    ]);
    $newRevision = advanceApplicationStateRevision($pdo);
    $pdo->commit();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");

    jsonResponse(['ok' => true, 'revision' => $newRevision, 'port' => [
        'id' => $id,
        'code' => $code,
        'name' => $name,
        'country' => $country,
        'channelDepthMeters' => $channelDepth,
        'tideRestriction' => $tideRestriction,
        'operatingHours' => $operatingHours,
    ]]);
} catch (InvalidArgumentException | RuntimeException $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    jsonResponse(['error' => $error->getMessage()], 400);
} catch (Throwable $error) {
    if ($pdo->inTransaction()) $pdo->rollBack();
    $pdo->query("SELECT RELEASE_LOCK('maritimport_app_state')");
    error_log('Master Port write error: ' . $error->getMessage());
    jsonResponse(['error' => 'Database operation failed'], 500);
}
