<?php
declare(strict_types=1);

@ini_set('display_errors', '0');
@ini_set('display_startup_errors', '0');
@ini_set('html_errors', '0');
@ini_set('log_errors', '1');
if (function_exists('header_remove')) {
    @header_remove('X-Powered-By');
}

$publicDir = __DIR__;

// Support both two-tier (../src/Autoload.php, ../storage) and flat public_html/ (./src, ./storage) layouts
$isTwoTier = is_file($publicDir . '/../src/Autoload.php');
$srcDir = $isTwoTier ? realpath($publicDir . '/../src') : realpath($publicDir . '/src');

if ($srcDir === false || !is_file($srcDir . '/Autoload.php')) {
    http_response_code(500);
    header('Content-Type: application/json; charset=utf-8');
    echo '{"error":{"code":"INTERNAL_ERROR","message":"Application bootstrap failed"}}';
    exit;
}

$envStorageDir = getenv('BLACK_MUSIC_STORAGE_DIR');
if ($envStorageDir === false || trim($envStorageDir) === '') {
    $envStorageDir = isset($_SERVER['BLACK_MUSIC_STORAGE_DIR']) && is_string($_SERVER['BLACK_MUSIC_STORAGE_DIR'])
        ? $_SERVER['BLACK_MUSIC_STORAGE_DIR']
        : '';
}
if (trim($envStorageDir) === '' && isset($_SERVER['REDIRECT_BLACK_MUSIC_STORAGE_DIR']) && is_string($_SERVER['REDIRECT_BLACK_MUSIC_STORAGE_DIR'])) {
    $envStorageDir = $_SERVER['REDIRECT_BLACK_MUSIC_STORAGE_DIR'];
}
$envStorageDir = trim($envStorageDir);

if ($envStorageDir !== '') {
    $storageDir = rtrim($envStorageDir, "/\\");
} else {
    $storageDir = $isTwoTier
        ? dirname($publicDir) . '/storage'
        : $publicDir . '/storage';
}

// Route PHP runtime error_log into private storage/logs/ (never into public_html/error_log)
$logsDir = $storageDir . '/logs';
if (!is_dir($logsDir)) {
    @mkdir($logsDir, 0700, true);
}
@chmod($logsDir, 0700);
@ini_set('error_log', $logsDir . '/php-error.log');

// Handle PHP built-in development server static assets securely
if (PHP_SAPI === 'cli-server') {
    $rawPath = (string) (parse_url((string) ($_SERVER['REQUEST_URI'] ?? '/'), PHP_URL_PATH) ?: '/');
    $decodedPath = rawurldecode($rawPath);

    // Block dotfiles, internal dirs, sensitive files/extensions, and other .php scripts
    if (
        str_contains($decodedPath, '..') ||
        preg_match('#(^|/)\.#', $decodedPath) === 1 ||
        preg_match('#^/(src|storage|tests|docs|scripts|vendor|node_modules|server|client)(/|$)#i', $decodedPath) === 1 ||
        preg_match('#(^|/)(error_log|php_errorlog|composer\.(json|lock)|package(-lock)?\.json)$#i', $decodedPath) === 1 ||
        preg_match('#\.(db|db-wal|db-shm|sqlite|sqlite3|key|env|log|sql|bak|ini)$#i', $decodedPath) === 1 ||
        (preg_match('#\.php$#i', $decodedPath) === 1 && $decodedPath !== '/index.php')
    ) {
        http_response_code(403);
        header('Content-Type: text/plain; charset=utf-8');
        echo 'Forbidden';
        exit;
    }

    // Always route / and /index.html through App::handleSpa() so full CSP & security headers are applied
    if (
        $decodedPath !== '/' &&
        strtolower($decodedPath) !== '/index.html' &&
        !str_starts_with($decodedPath, '/api/') &&
        $decodedPath !== '/api'
    ) {
        $candidate = realpath($publicDir . $decodedPath);
        $realPublic = realpath($publicDir);
        if (
            $candidate !== false &&
            $realPublic !== false &&
            str_starts_with($candidate, $realPublic . DIRECTORY_SEPARATOR) &&
            is_file($candidate)
        ) {
            return false;
        }
    }
}

require_once $srcDir . '/Autoload.php';
BlackMusic\Autoload::register($srcDir);

use BlackMusic\App;
use BlackMusic\Config;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;

try {
    $config = Config::fromEnvironment($storageDir, $publicDir);
    $app = new App($config);
    $request = Request::fromGlobals($config);
    $app->handle($request);
} catch (Throwable $e) {
    Response::logError('Fatal bootstrap error', [
        'type' => get_class($e),
        'message' => $e->getMessage(),
    ], $storageDir . '/logs/php-error.log');
    if (!headers_sent()) {
        http_response_code(500);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
    }
    echo '{"error":{"code":"INTERNAL_ERROR","message":"An unexpected internal error occurred"}}';
}
