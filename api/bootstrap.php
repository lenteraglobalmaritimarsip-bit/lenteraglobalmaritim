<?php

declare(strict_types=1);

date_default_timezone_set('Asia/Jakarta');

$config = require __DIR__ . '/config.php';
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '' && hash_equals($config['allowed_origin'], $origin)) {
    header('Access-Control-Allow-Origin: ' . $origin);
    header('Access-Control-Allow-Credentials: true');
    header('Vary: Origin');
}
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, X-CSRF-Token');
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate');

if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
    http_response_code(204);
    exit;
}

session_name($config['session_name']);
session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    'httponly' => true,
    'samesite' => 'Strict',
]);
if (session_status() !== PHP_SESSION_ACTIVE) {
    session_start();
}

function db(): PDO
{
    static $connection = null;
    global $config;

    if ($connection instanceof PDO) return $connection;

    $dbConfig = $config['db'];
    $dsn = sprintf(
        'mysql:host=%s;port=%d;dbname=%s;charset=%s',
        $dbConfig['host'],
        $dbConfig['port'],
        $dbConfig['name'],
        $dbConfig['charset'],
    );
    $connection = new PDO($dsn, $dbConfig['user'], $dbConfig['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
    ]);
    return $connection;
}

function applicationStateRevision(PDO $pdo): string
{
    $revision = $pdo->query('SELECT revision FROM app_state_meta WHERE id = 1')->fetchColumn();
    if ($revision === false) {
        throw new RuntimeException('Application state revision row is missing. Apply the payment voucher write support migration.');
    }
    return (string) $revision;
}

function advanceApplicationStateRevision(PDO $pdo): string
{
    $updated = $pdo->exec('UPDATE app_state_meta SET revision = revision + 1 WHERE id = 1');
    if ($updated !== 1) {
        throw new RuntimeException('Application state revision could not be advanced. Apply the payment voucher write support migration.');
    }
    return applicationStateRevision($pdo);
}

function jsonResponse(array $payload, int $status = 200): never
{
    http_response_code($status);
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    if ($json === false) $json = '{"error":"Server response could not be encoded"}';
    $acceptEncoding = (string) ($_SERVER['HTTP_ACCEPT_ENCODING'] ?? '');
    if (strlen($json) >= 100000
        && str_contains(strtolower($acceptEncoding), 'gzip')
        && function_exists('gzencode')) {
        header('Content-Encoding: gzip');
        header('Vary: Accept-Encoding');
        echo gzencode($json, 6);
        exit;
    }
    echo $json;
    exit;
}

function requireMethod(string ...$methods): void
{
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if (!in_array($method, $methods, true)) {
        header('Allow: ' . implode(', ', $methods));
        jsonResponse(['error' => 'Method not allowed'], 405);
    }
}

function requireAuthenticatedUser(): array
{
    if (empty($_SESSION['user'])) {
        jsonResponse(['error' => 'Authentication required'], 401);
    }
    $query = db()->prepare('SELECT status, role FROM users WHERE id = :id LIMIT 1');
    $query->execute(['id' => $_SESSION['user']['id']]);
    $account = $query->fetch();
    if (!$account || $account['status'] !== 'ACTIVE') {
        $_SESSION = [];
        session_destroy();
        jsonResponse(['error' => 'Akun tidak aktif. Hubungi administrator.'], 401);
    }
    $_SESSION['user']['role'] = $account['role'];
    return $_SESSION['user'];
}

function requireCsrfToken(): void
{
    $provided = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
    $expected = $_SESSION['csrf_token'] ?? '';
    if (!is_string($provided) || !is_string($expected) || $expected === '' || !hash_equals($expected, $provided)) {
        jsonResponse(['error' => 'Invalid CSRF token'], 403);
    }
}

function requestJson(): array
{
    $raw = file_get_contents('php://input');
    $data = json_decode($raw ?: '', true);
    if (!is_array($data)) jsonResponse(['error' => 'Invalid JSON request'], 400);
    return $data;
}
