<?php
declare(strict_types=1);

namespace BlackMusic\Http;

use BlackMusic\Config;
use JsonException;

final class Request
{
    /** @var array<string, mixed>|null */
    private ?array $parsedJson = null;

    /**
     * @param array<string, string> $query
     * @param array<string, string> $headers Lowercase header names
     */
    public function __construct(
        public readonly string $method,
        public readonly string $path,
        public readonly array $query,
        public readonly array $headers,
        public readonly string $rawBody,
        public readonly string $clientIp,
        public readonly bool $isHttps,
        public readonly string $serverOrigin,
        private readonly bool $bodyTooLarge = false,
    ) {}

    public static function fromGlobals(Config $config): self
    {
        $method = strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? 'GET'));
        $uri = (string) ($_SERVER['REQUEST_URI'] ?? '/');
        $rawPath = (string) (parse_url($uri, PHP_URL_PATH) ?: '/');
        $path = '/' . ltrim($rawPath, '/');
        if ($path !== '/' && str_ends_with($path, '/')) {
            $path = rtrim($path, '/');
        }

        $query = [];
        foreach ($_GET as $k => $v) {
            if (is_string($k) && is_scalar($v)) {
                $query[$k] = (string) $v;
            }
        }

        $headers = self::extractHeaders();

        $remoteAddr = is_string($_SERVER['REMOTE_ADDR'] ?? null) && $_SERVER['REMOTE_ADDR'] !== ''
            ? trim($_SERVER['REMOTE_ADDR'])
            : '127.0.0.1';

        $isTrustedProxy = $config->isTrustedProxyIp($remoteAddr);
        $clientIp = $remoteAddr;

        if ($isTrustedProxy) {
            $resolvedFromCf = false;
            if ($config->trustCfConnectingIp && isset($headers['cf-connecting-ip'])) {
                $cfIp = trim($headers['cf-connecting-ip']);
                if (
                    $cfIp !== '' &&
                    filter_var($cfIp, FILTER_VALIDATE_IP) !== false &&
                    !$config->isTrustedProxyIp($cfIp)
                ) {
                    $clientIp = $cfIp;
                    $resolvedFromCf = true;
                }
            }

            if (!$resolvedFromCf && isset($headers['x-forwarded-for'])) {
                // Traverse right-to-left and pick the rightmost valid IP that is NOT a trusted proxy
                // to prevent leftmost X-Forwarded-For spoofing (Astra M1).
                $forwarded = array_reverse(array_map('trim', explode(',', $headers['x-forwarded-for'])));
                foreach ($forwarded as $candidate) {
                    if (
                        $candidate !== '' &&
                        filter_var($candidate, FILTER_VALIDATE_IP) !== false &&
                        !$config->isTrustedProxyIp($candidate)
                    ) {
                        $clientIp = $candidate;
                        break;
                    }
                }
            }
        }

        $httpsHeader = strtolower((string) ($_SERVER['HTTPS'] ?? ''));
        $requestScheme = strtolower((string) ($_SERVER['REQUEST_SCHEME'] ?? ''));
        $serverPort = (int) ($_SERVER['SERVER_PORT'] ?? 80);
        $forwardedProto = $isTrustedProxy ? strtolower($headers['x-forwarded-proto'] ?? '') : '';

        $isHttps = ($httpsHeader !== '' && $httpsHeader !== 'off')
            || $requestScheme === 'https'
            || $serverPort === 443
            || $forwardedProto === 'https'
            || ($config->appUrl !== '' && str_starts_with(strtolower($config->appUrl), 'https://'));

        // Derive canonical server origin from server config (never trusting X-Forwarded-Host)
        $serverName = is_string($_SERVER['SERVER_NAME'] ?? null) && $_SERVER['SERVER_NAME'] !== ''
            ? strtolower(trim($_SERVER['SERVER_NAME']))
            : '127.0.0.1';
        $scheme = $isHttps ? 'https' : 'http';
        $isDefaultPort = ($isHttps && $serverPort === 443) || (!$isHttps && $serverPort === 80);
        $serverOrigin = $isDefaultPort
            ? sprintf('%s://%s', $scheme, $serverName)
            : sprintf('%s://%s:%d', $scheme, $serverName, $serverPort);

        $bodyTooLarge = false;
        $rawBody = '';

        $contentLength = isset($headers['content-length']) ? (int) $headers['content-length'] : 0;
        if ($contentLength > Config::MAX_JSON_BODY_BYTES) {
            $bodyTooLarge = true;
        } elseif (in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
            $read = file_get_contents('php://input', false, null, 0, Config::MAX_JSON_BODY_BYTES + 1);
            if ($read !== false) {
                if (strlen($read) > Config::MAX_JSON_BODY_BYTES) {
                    $bodyTooLarge = true;
                } else {
                    $rawBody = $read;
                }
            }
        }

        return new self(
            method: $method,
            path: $path,
            query: $query,
            headers: $headers,
            rawBody: $rawBody,
            clientIp: $clientIp,
            isHttps: $isHttps,
            serverOrigin: $serverOrigin,
            bodyTooLarge: $bodyTooLarge,
        );
    }

    /**
     * Helper factory for automated tests.
     *
     * @param array<string, string> $query
     * @param array<string, string> $headers
     */
    public static function create(
        string $method,
        string $path,
        array $query = [],
        array $headers = [],
        string $rawBody = '',
        string $clientIp = '127.0.0.1',
        bool $isHttps = false,
        string $serverOrigin = 'http://127.0.0.1:8080',
    ): self {
        $normalizedHeaders = [];
        foreach ($headers as $k => $v) {
            $normalizedHeaders[strtolower($k)] = $v;
        }
        $normalizedPath = '/' . ltrim($path, '/');
        if ($normalizedPath !== '/' && str_ends_with($normalizedPath, '/')) {
            $normalizedPath = rtrim($normalizedPath, '/');
        }
        $tooLarge = strlen($rawBody) > Config::MAX_JSON_BODY_BYTES;

        return new self(
            method: strtoupper($method),
            path: $normalizedPath,
            query: $query,
            headers: $normalizedHeaders,
            rawBody: $tooLarge ? '' : $rawBody,
            clientIp: $clientIp,
            isHttps: $isHttps,
            serverOrigin: $serverOrigin,
            bodyTooLarge: $tooLarge,
        );
    }

    public function header(string $name): ?string
    {
        return $this->headers[strtolower($name)] ?? null;
    }

    public function queryParam(string $name): ?string
    {
        return $this->query[$name] ?? null;
    }

    public function isMutating(): bool
    {
        return in_array($this->method, ['POST', 'PUT', 'PATCH', 'DELETE'], true);
    }

    /**
     * Parses and caches JSON request body, enforcing the 100 KB limit.
     *
     * @return array<string, mixed>
     */
    public function json(): array
    {
        if ($this->bodyTooLarge) {
            throw new HttpException(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 100 KB limit');
        }

        if ($this->parsedJson !== null) {
            return $this->parsedJson;
        }

        $trimmed = trim($this->rawBody);
        if ($trimmed === '') {
            $this->parsedJson = [];
            return [];
        }

        try {
            $decoded = json_decode($trimmed, true, 16, JSON_THROW_ON_ERROR);
        } catch (JsonException) {
            throw new HttpException(400, 'INVALID_JSON', 'Request body must be valid JSON');
        }

        if (!is_array($decoded) || $trimmed[0] !== '{') {
            throw new HttpException(400, 'INVALID_JSON', 'Request body must be a JSON object');
        }

        /** @var array<string, mixed> $decoded */
        $this->parsedJson = $decoded;
        return $decoded;
    }

    public function assertBodySize(): void
    {
        if ($this->bodyTooLarge) {
            throw new HttpException(413, 'PAYLOAD_TOO_LARGE', 'Request body exceeds 100 KB limit');
        }
    }

    /**
     * @return array<string, string>
     */
    private static function extractHeaders(): array
    {
        $headers = [];

        foreach ($_SERVER as $key => $value) {
            if (!is_string($key) || !is_string($value)) {
                continue;
            }
            if (str_starts_with($key, 'HTTP_')) {
                $name = strtolower(str_replace('_', '-', substr($key, 5)));
                $headers[$name] = $value;
            } elseif ($key === 'CONTENT_TYPE') {
                $headers['content-type'] = $value;
            } elseif ($key === 'CONTENT_LENGTH') {
                $headers['content-length'] = $value;
            } elseif ($key === 'REDIRECT_HTTP_RANGE' && !isset($headers['range'])) {
                $headers['range'] = $value;
            }
        }

        if (function_exists('getallheaders')) {
            $all = @getallheaders();
            if (is_array($all)) {
                foreach ($all as $k => $v) {
                    if (is_string($k) && is_string($v)) {
                        $lower = strtolower($k);
                        if (!isset($headers[$lower])) {
                            $headers[$lower] = $v;
                        }
                    }
                }
            }
        }

        return $headers;
    }
}
