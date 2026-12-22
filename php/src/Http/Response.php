<?php
declare(strict_types=1);

namespace BlackMusic\Http;

final class Response
{
    private const API_CSP = "default-src 'none'; frame-ancestors 'none'";
    private const SPA_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; manifest-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

    private const SENSITIVE_KEY_PATTERNS = [
        'secret',
        'token',
        'password',
        'authorization',
        'cookie',
        'key',
        'verifier',
        'code',
    ];

    /**
     * @param array<string, string> $headers
     */
    public function __construct(
        public readonly int $statusCode,
        public readonly array $headers,
        public readonly string $body,
        public readonly bool $alreadyEmitted = false,
    ) {}

    /**
     * @param array<string, mixed>|list<mixed> $data
     * @param array<string, string> $headers
     */
    public static function json(array $data, int $statusCode = 200, array $headers = []): self
    {
        $encoded = json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($encoded === false) {
            $encoded = '{"error":{"code":"INTERNAL_ERROR","message":"JSON encoding failed"}}';
            $statusCode = 500;
        }

        $headers['Content-Type'] = 'application/json; charset=utf-8';
        return new self($statusCode, $headers, $encoded);
    }

    /**
     * @param array<string, string> $headers
     */
    public static function error(int $statusCode, string $code, string $message, array $headers = []): self
    {
        return self::json([
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
        ], $statusCode, $headers);
    }

    /**
     * @param array<string, string> $headers
     */
    public static function redirect(string $location, int $statusCode = 302, array $headers = []): self
    {
        // Guard against header injection
        $safeLocation = str_replace(["\r", "\n"], '', $location);
        $headers['Location'] = $safeLocation;
        return new self($statusCode, $headers, '');
    }

    /**
     * @param array<string, string> $headers
     */
    public static function empty(int $statusCode = 204, array $headers = []): self
    {
        return new self($statusCode, $headers, '');
    }

    /**
     * @param array<string, string> $headers
     */
    public static function html(string $html, int $statusCode = 200, array $headers = []): self
    {
        $headers['Content-Type'] = 'text/html; charset=utf-8';
        return new self($statusCode, $headers, $html);
    }

    public static function streamed(int $statusCode = 200): self
    {
        return new self($statusCode, [], '', true);
    }

    /**
     * Returns Astra baseline security headers.
     *
     * @return array<string, string>
     */
    public static function securityHeaders(bool $isHttps, bool $isApi): array
    {
        $headers = [
            'X-Content-Type-Options' => 'nosniff',
            'X-Frame-Options' => 'DENY',
            'Referrer-Policy' => 'no-referrer',
            'Permissions-Policy' => 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
            'Cross-Origin-Resource-Policy' => 'same-origin',
            'Cross-Origin-Opener-Policy' => 'same-origin',
            'Content-Security-Policy' => $isApi ? self::API_CSP : self::SPA_CSP,
        ];

        if ($isApi) {
            $headers['Cache-Control'] = 'no-store';
            $headers['CDN-Cache-Control'] = 'no-store';
            $headers['Cloudflare-CDN-Cache-Control'] = 'no-store';
            $headers['Vary'] = 'Cookie';
        }

        if ($isHttps) {
            $headers['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
        }

        return $headers;
    }

    /**
     * Merge additional headers (e.g. CORS/security) into a new immutable Response.
     *
     * @param array<string, string> $extraHeaders
     */
    public function withHeaders(array $extraHeaders): self
    {
        if ($extraHeaders === []) {
            return $this;
        }
        return new self(
            $this->statusCode,
            array_merge($extraHeaders, $this->headers),
            $this->body,
            $this->alreadyEmitted,
        );
    }

    public function emit(bool $isHttps, bool $isApi): void
    {
        if ($this->alreadyEmitted) {
            return;
        }

        if (!headers_sent()) {
            if (function_exists('header_remove')) {
                @header_remove('X-Powered-By');
            }
            http_response_code($this->statusCode);

            $secHeaders = self::securityHeaders($isHttps, $isApi);
            $merged = array_merge($secHeaders, $this->headers);
            // Preserve both Vary: Cookie and any additional Vary value (e.g., dev CORS Vary: Origin)
            if (isset($secHeaders['Vary'], $this->headers['Vary']) && $secHeaders['Vary'] !== $this->headers['Vary']) {
                $varyParts = array_unique(array_filter(array_map(
                    'trim',
                    explode(',', $secHeaders['Vary'] . ',' . $this->headers['Vary'])
                )));
                $merged['Vary'] = implode(', ', $varyParts);
            }
            foreach ($merged as $name => $value) {
                $safeName = str_replace(["\r", "\n"], '', $name);
                $safeValue = str_replace(["\r", "\n"], '', $value);
                header($safeName . ': ' . $safeValue, true);
            }
        }

        if ($this->body !== '') {
            echo $this->body;
        }
    }

    /**
     * Redacted structured error logger writing to storage/logs/php-error.log.
     *
     * @param array<string, mixed> $context
     */
    public static function logError(string $message, array $context, string $logPath): void
    {
        $dir = dirname($logPath);
        if (!is_dir($dir)) {
            @mkdir($dir, 0700, true);
            @chmod($dir, 0700);
        }

        $redactedContext = self::redactContext($context);
        $entry = [
            'ts' => gmdate('Y-m-d\TH:i:s\Z'),
            'level' => 'error',
            'msg' => self::redactString($message),
            'ctx' => $redactedContext,
        ];

        $line = json_encode($entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
        if ($line !== false) {
            @file_put_contents($logPath, $line . "\n", FILE_APPEND | LOCK_EX);
            @chmod($logPath, 0600);
        }
    }

    /**
     * @param array<string, mixed> $context
     * @return array<string, mixed>
     */
    private static function redactContext(array $context): array
    {
        $out = [];
        foreach ($context as $k => $v) {
            $lowerKey = strtolower((string) $k);
            $isSensitive = false;
            foreach (self::SENSITIVE_KEY_PATTERNS as $pattern) {
                if (str_contains($lowerKey, $pattern)) {
                    $isSensitive = true;
                    break;
                }
            }

            if ($isSensitive) {
                $out[$k] = '[REDACTED]';
            } elseif (is_array($v)) {
                $out[$k] = self::redactContext($v);
            } elseif (is_string($v)) {
                $out[$k] = self::redactString($v);
            } elseif (is_scalar($v) || $v === null) {
                $out[$k] = $v;
            } else {
                $out[$k] = get_debug_type($v);
            }
        }
        return $out;
    }

    private static function redactString(string $input): string
    {
        $redacted = preg_replace('/Bearer\s+[A-Za-z0-9\-._~+\/]+=*/i', 'Bearer [REDACTED]', $input) ?? $input;
        $redacted = preg_replace('/(client_secret|refresh_token|access_token|password|code_verifier)=[^&\s]+/i', '$1=[REDACTED]', $redacted) ?? $redacted;
        return substr($redacted, 0, 500);
    }
}
