<?php
declare(strict_types=1);

namespace BlackMusic;

use RuntimeException;

final readonly class Config
{
    public const DEFAULT_STREAM_MAX_CHUNK_BYTES = 2097152; // 2 MiB
    public const MIN_STREAM_MAX_CHUNK_BYTES = 65536;       // 64 KiB
    public const MAX_STREAM_MAX_CHUNK_BYTES = 16777216;    // 16 MiB
    public const MAX_JSON_BODY_BYTES = 102400;             // 100 KiB

    /**
     * @param list<string> $trustedProxyIps
     * @param list<string> $devCorsOrigins
     */
    public function __construct(
        public string $appEnv,
        public string $appUrl,
        public string $googleRedirectUri,
        public ?string $googleClientId,
        public ?string $googleClientSecret,
        public ?string $appEncryptionKey,
        public string $storageDir,
        public string $publicDir,
        public string $dbPath,
        public string $masterKeyPath,
        public string $sessionsDir,
        public string $logsDir,
        public string $errorLogPath,
        public int $streamMaxChunkBytes,
        public array $trustedProxyIps,
        public array $devCorsOrigins,
        public string $originProxySecret = '',
        public string $originProxyHeader = 'X-Origin-Verify',
        public bool $trustCfConnectingIp = false,
        public string $dbDriver = 'sqlite',
        public string $dbHost = '127.0.0.1',
        public int $dbPort = 3306,
        public string $dbDatabase = '',
        public string $dbUsername = '',
        public string $dbPassword = '',
        public string $dbSocket = '',
        public string $dbCharset = 'utf8mb4',
        public string $dbSslCa = '',
    ) {}

    public function isDevelopment(): bool
    {
        return $this->appEnv === 'development';
    }

    public function isProduction(): bool
    {
        return !$this->isDevelopment();
    }

    public function isTrustedProxyIp(string $ip): bool
    {
        $ipBin = @inet_pton(trim($ip));
        if ($ipBin === false) {
            return false;
        }
        $ipLen = strlen($ipBin);

        foreach ($this->trustedProxyIps as $entry) {
            if (!str_contains($entry, '/')) {
                $entryBin = @inet_pton($entry);
                if ($entryBin !== false && $entryBin === $ipBin) {
                    return true;
                }
                continue;
            }

            [$network, $prefixStr] = explode('/', $entry, 2);
            $netBin = @inet_pton($network);
            if ($netBin === false || strlen($netBin) !== $ipLen) {
                continue;
            }

            $prefixLen = (int) $prefixStr;
            $fullBytes = intdiv($prefixLen, 8);
            $remBits = $prefixLen % 8;

            if ($fullBytes > 0 && substr($ipBin, 0, $fullBytes) !== substr($netBin, 0, $fullBytes)) {
                continue;
            }
            if ($remBits > 0) {
                $mask = (0xFF << (8 - $remBits)) & 0xFF;
                if ((ord($ipBin[$fullBytes]) & $mask) !== (ord($netBin[$fullBytes]) & $mask)) {
                    continue;
                }
            }
            return true;
        }

        return false;
    }

    public static function isValidIpOrCidr(string $entry): bool
    {
        $trimmed = trim($entry);
        if ($trimmed === '') {
            return false;
        }

        if (!str_contains($trimmed, '/')) {
            return filter_var($trimmed, FILTER_VALIDATE_IP) !== false;
        }

        $parts = explode('/', $trimmed);
        if (count($parts) !== 2) {
            return false;
        }

        [$ip, $prefixStr] = $parts;
        if (preg_match('/^\d{1,3}$/', $prefixStr) !== 1) {
            return false;
        }
        $prefix = (int) $prefixStr;

        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4) !== false) {
            return $prefix >= 0 && $prefix <= 32;
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false) {
            return $prefix >= 0 && $prefix <= 128;
        }

        return false;
    }

    /**
     * Returns canonical scheme://host[:port] for APP_URL, or null if not configured.
     */
    public function getAppOrigin(): ?string
    {
        if ($this->appUrl === '') {
            return null;
        }
        return self::extractOrigin($this->appUrl);
    }

    /**
     * Returns canonical lowercase host[:port] (without default 80/443 port) for APP_URL, or null if unset.
     */
    public function getAppHostPort(): ?string
    {
        if ($this->appUrl === '') {
            return null;
        }
        $parts = parse_url($this->appUrl);
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            return null;
        }
        $scheme = strtolower((string) $parts['scheme']);
        $host = strtolower((string) $parts['host']);
        $port = isset($parts['port']) ? (int) $parts['port'] : null;
        $isDefaultPort = ($scheme === 'https' && $port === 443) || ($scheme === 'http' && $port === 80);

        return ($port !== null && !$isDefaultPort)
            ? sprintf('%s:%d', $host, $port)
            : $host;
    }

    public static function extractOrigin(string $url): ?string
    {
        $parts = parse_url($url);
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            return null;
        }
        $scheme = strtolower((string) $parts['scheme']);
        $host = strtolower((string) $parts['host']);
        $port = isset($parts['port']) ? (int) $parts['port'] : null;

        $isDefaultPort = ($scheme === 'https' && $port === 443) || ($scheme === 'http' && $port === 80);
        if ($port !== null && !$isDefaultPort) {
            return sprintf('%s://%s:%d', $scheme, $host, $port);
        }

        return sprintf('%s://%s', $scheme, $host);
    }

    public static function fromEnvironment(string $storageDir, string $publicDir): self
    {
        $storageDir = rtrim($storageDir, "/\\");
        $publicDir = rtrim($publicDir, "/\\");

        // Load optional storage/.env without overwriting real server environment variables
        $dotEnv = self::parseDotEnvFile($storageDir . '/.env');

        $get = static function (string $key, string $default = '') use ($dotEnv): string {
            $envVal = getenv($key);
            if ($envVal !== false && trim($envVal) !== '') {
                return trim($envVal);
            }
            if (isset($_SERVER[$key]) && is_string($_SERVER[$key]) && trim($_SERVER[$key]) !== '') {
                return trim($_SERVER[$key]);
            }
            if (isset($dotEnv[$key]) && trim($dotEnv[$key]) !== '') {
                return trim($dotEnv[$key]);
            }
            return $default;
        };

        $rawEnv = strtolower($get('APP_ENV', 'production'));
        $appEnv = $rawEnv === 'development' ? 'development' : 'production';
        $isDev = $appEnv === 'development';

        $rawAppUrl = $get('APP_URL', '');
        if ($rawAppUrl === '') {
            $rawAppUrl = $get('APP_BASE_URL', '');
        }
        if ($rawAppUrl === '' && $isDev) {
            $rawAppUrl = 'http://127.0.0.1:8080';
        }
        $appUrl = rtrim($rawAppUrl, '/');
        if ($appUrl !== '') {
            self::assertValidAppUrl($appUrl, $isDev, 'APP_URL');
        }

        $rawRedirectUri = $get('GOOGLE_REDIRECT_URI', '');
        if ($rawRedirectUri === '' && $appUrl !== '') {
            $rawRedirectUri = $appUrl . '/api/auth/callback';
        }
        if ($rawRedirectUri !== '') {
            self::assertValidAppUrl($rawRedirectUri, $isDev, 'GOOGLE_REDIRECT_URI');
        }

        $googleClientId = $get('GOOGLE_CLIENT_ID', '');
        $googleClientSecret = $get('GOOGLE_CLIENT_SECRET', '');

        $encKey = $get('APP_ENCRYPTION_KEY', '');
        if ($encKey !== '' && preg_match('/^[a-fA-F0-9]{64}$/', $encKey) !== 1) {
            throw new RuntimeException('APP_ENCRYPTION_KEY must be exactly 64 hexadecimal characters (32 bytes)');
        }

        $rawChunk = $get('STREAM_MAX_CHUNK_BYTES', (string) self::DEFAULT_STREAM_MAX_CHUNK_BYTES);
        $chunkBytes = filter_var($rawChunk, FILTER_VALIDATE_INT);
        if ($chunkBytes === false) {
            $chunkBytes = self::DEFAULT_STREAM_MAX_CHUNK_BYTES;
        }
        $chunkBytes = max(self::MIN_STREAM_MAX_CHUNK_BYTES, min(self::MAX_STREAM_MAX_CHUNK_BYTES, $chunkBytes));

        $trustedProxyRaw = $get('TRUSTED_PROXY_IPS', '');
        $trustedProxyIps = [];
        if ($trustedProxyRaw !== '') {
            foreach (explode(',', $trustedProxyRaw) as $ipOrCidr) {
                $trimmed = trim($ipOrCidr);
                if (self::isValidIpOrCidr($trimmed)) {
                    $trustedProxyIps[] = $trimmed;
                }
            }
        }

        $devCorsOrigins = [];
        if ($isDev) {
            $rawOrigins = $get(
                'DEV_CORS_ORIGINS',
                'http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8080,http://localhost:8080'
            );
            foreach (explode(',', $rawOrigins) as $origin) {
                $norm = self::extractOrigin(trim($origin));
                if ($norm !== null) {
                    $devCorsOrigins[] = $norm;
                }
            }
            $devCorsOrigins = array_values(array_unique($devCorsOrigins));
        }

        $originProxySecret = $get('ORIGIN_PROXY_SECRET', '');
        $originProxyHeader = $get('ORIGIN_PROXY_HEADER', 'X-Origin-Verify');
        if ($originProxyHeader === '' || preg_match('/^[A-Za-z0-9-]{1,64}$/', $originProxyHeader) !== 1) {
            throw new RuntimeException('ORIGIN_PROXY_HEADER must be a valid HTTP header name (alphanumeric and hyphens)');
        }

        $trustCfRaw = strtolower($get('TRUST_CF_CONNECTING_IP', 'false'));
        $trustCfConnectingIp = in_array($trustCfRaw, ['1', 'true', 'yes', 'on'], true);

        $rawDbDriver = strtolower($get('DB_DRIVER', 'sqlite'));
        if ($rawDbDriver === 'mariadb') {
            $rawDbDriver = 'mysql';
        }
        if (!in_array($rawDbDriver, ['sqlite', 'mysql'], true)) {
            throw new RuntimeException('DB_DRIVER must be "sqlite" or "mysql"');
        }

        $dbHost = $get('DB_HOST', '127.0.0.1');
        $rawDbPort = $get('DB_PORT', '3306');
        $dbPort = filter_var($rawDbPort, FILTER_VALIDATE_INT);
        if ($dbPort === false || $dbPort < 1 || $dbPort > 65535) {
            $dbPort = 3306;
        }
        $dbDatabase = $get('DB_DATABASE', '');
        $dbUsername = $get('DB_USERNAME', '');
        $dbPassword = $get('DB_PASSWORD', '');
        $dbSocket = $get('DB_SOCKET', '');
        $dbCharset = $get('DB_CHARSET', 'utf8mb4');
        if (preg_match('/^[a-zA-Z0-9_]{1,32}$/', $dbCharset) !== 1) {
            $dbCharset = 'utf8mb4';
        }
        $dbSslCa = $get('DB_SSL_CA', '');

        if ($rawDbDriver === 'mysql') {
            if ($dbDatabase === '' || $dbUsername === '') {
                throw new RuntimeException('DB_DATABASE and DB_USERNAME are required when DB_DRIVER=mysql');
            }
        }

        $sessionsDir = $storageDir . '/sessions';
        $logsDir = $storageDir . '/logs';

        return new self(
            appEnv: $appEnv,
            appUrl: $appUrl,
            googleRedirectUri: $rawRedirectUri,
            googleClientId: $googleClientId !== '' ? $googleClientId : null,
            googleClientSecret: $googleClientSecret !== '' ? $googleClientSecret : null,
            appEncryptionKey: $encKey !== '' ? strtolower($encKey) : null,
            storageDir: $storageDir,
            publicDir: $publicDir,
            dbPath: $storageDir . '/black-music.db',
            masterKeyPath: $storageDir . '/.master.key',
            sessionsDir: $sessionsDir,
            logsDir: $logsDir,
            errorLogPath: $logsDir . '/php-error.log',
            streamMaxChunkBytes: $chunkBytes,
            trustedProxyIps: $trustedProxyIps,
            devCorsOrigins: $devCorsOrigins,
            originProxySecret: $originProxySecret,
            originProxyHeader: $originProxyHeader,
            trustCfConnectingIp: $trustCfConnectingIp,
            dbDriver: $rawDbDriver,
            dbHost: $dbHost,
            dbPort: $dbPort,
            dbDatabase: $dbDatabase,
            dbUsername: $dbUsername,
            dbPassword: $dbPassword,
            dbSocket: $dbSocket,
            dbCharset: $dbCharset,
            dbSslCa: $dbSslCa,
        );
    }

    private static function assertValidAppUrl(string $url, bool $isDev, string $name): void
    {
        if (filter_var($url, FILTER_VALIDATE_URL) === false) {
            throw new RuntimeException(sprintf('%s must be a valid absolute URL', $name));
        }
        if (str_contains($url, '?') || str_contains($url, '#') || str_contains($url, '@')) {
            throw new RuntimeException(sprintf('%s must not contain userinfo, query string, or fragment', $name));
        }
        $parts = parse_url($url);
        if (!is_array($parts) || empty($parts['scheme']) || empty($parts['host'])) {
            throw new RuntimeException(sprintf('%s must include scheme and host', $name));
        }
        if (
            isset($parts['user']) ||
            isset($parts['pass']) ||
            isset($parts['query']) ||
            isset($parts['fragment'])
        ) {
            throw new RuntimeException(sprintf('%s must not contain userinfo, query string, or fragment', $name));
        }

        $scheme = strtolower((string) $parts['scheme']);
        $host = strtolower((string) $parts['host']);

        if ($scheme === 'https') {
            return;
        }

        if ($scheme === 'http' && $isDev && (in_array($host, ['127.0.0.1', 'localhost', '[::1]', '::1'], true) || str_ends_with($host, '.test'))) {
            return;
        }

        throw new RuntimeException(
            sprintf('%s must use https:// in production (loopback http:// is only allowed when APP_ENV=development)', $name)
        );
    }

    /**
     * Minimal zero-dependency .env parser supporting comments and quoted values.
     *
     * @return array<string, string>
     */
    private static function parseDotEnvFile(string $path): array
    {
        if (!is_file($path) || !is_readable($path)) {
            return [];
        }

        $lines = @file($path, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
        if ($lines === false) {
            return [];
        }

        $values = [];
        foreach ($lines as $line) {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, '#')) {
                continue;
            }
            $eqPos = strpos($trimmed, '=');
            if ($eqPos === false || $eqPos === 0) {
                continue;
            }
            $key = trim(substr($trimmed, 0, $eqPos));
            if (preg_match('/^[A-Z0-9_]+$/', $key) !== 1) {
                continue;
            }
            $val = trim(substr($trimmed, $eqPos + 1));
            $len = strlen($val);
            if ($len >= 2 && (($val[0] === '"' && $val[$len - 1] === '"') || ($val[0] === "'" && $val[$len - 1] === "'"))) {
                $val = substr($val, 1, -1);
            }
            $values[$key] = $val;
        }

        return $values;
    }
}
