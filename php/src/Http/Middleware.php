<?php
declare(strict_types=1);

namespace BlackMusic\Http;

use BlackMusic\Config;
use BlackMusic\Services\OwnerAuthService;

final class Middleware
{
    /**
     * Exact 5-route public allowlist (Astra §2.1).
     * NO other /api/* route may bypass Owner Auth.
     */
    private const PUBLIC_ALLOWLIST = [
        'GET /api/health' => true,
        'GET /api/owner/status' => true,
        'POST /api/owner/setup' => true,
        'POST /api/owner/login' => true,
        'GET /api/auth/callback' => true,
    ];

    /**
     * Mutating routes exempt from X-CSRF-Token (pre-session endpoints).
     * Still strictly require Content-Type: application/json + Origin/Sec-Fetch-Site checks.
     */
    private const CSRF_EXEMPT_MUTATING = [
        'POST /api/owner/setup' => true,
        'POST /api/owner/login' => true,
    ];

    public function __construct(
        private readonly Config $config,
        private readonly OwnerAuthService $ownerAuth,
    ) {}

    /**
     * Compute optional development-only CORS headers.
     * Production NEVER sends Access-Control-Allow-Origin.
     *
     * @return array<string, string>
     */
    public function corsHeaders(Request $request): array
    {
        if (!$this->config->isDevelopment()) {
            return [];
        }

        $origin = $request->header('origin');
        if ($origin === null || $origin === '') {
            return [];
        }

        $normalized = Config::extractOrigin($origin);
        if ($normalized === null || !in_array($normalized, $this->config->devCorsOrigins, true)) {
            return [];
        }

        return [
            'Access-Control-Allow-Origin' => $normalized,
            'Vary' => 'Origin',
            'Access-Control-Allow-Credentials' => 'true',
            'Access-Control-Allow-Methods' => 'GET, POST, PATCH, DELETE, OPTIONS',
            'Access-Control-Allow-Headers' => 'Content-Type, X-CSRF-Token, Range',
        ];
    }

    /**
     * Optional Cloudflare/reverse-proxy Origin Lock verification.
     * When ORIGIN_PROXY_SECRET is configured, blocks direct origin bypass attempts with 403.
     */
    public function enforceOriginProxySecret(Request $request): void
    {
        if ($this->config->originProxySecret === '') {
            return;
        }

        $provided = $request->header($this->config->originProxyHeader);
        if ($provided === null || $provided === '' || !hash_equals($this->config->originProxySecret, $provided)) {
            throw new HttpException(403, 'ORIGIN_VERIFICATION_FAILED', 'Direct origin access is forbidden');
        }
    }

    /**
     * Enforces Origin Lock, Host pinning, mutating-route CSRF/Origin/Content-Type checks, and fail-closed Owner Auth gate.
     */
    public function enforceApiGuards(Request $request): void
    {
        $routeKey = $request->method . ' ' . $request->path;

        // -1. Optional Origin Lock verification (blocks direct IP origin bypass)
        $this->enforceOriginProxySecret($request);

        // 0. Host header pinning against APP_URL (when configured and Host header present)
        $this->enforceHostHeader($request);

        // 1. Unconditional mutating-route protections (including setup & login)
        if ($request->isMutating()) {
            $request->assertBodySize();
            $this->enforceJsonContentType($request);
            $this->enforceSameOriginHeaders($request);
        }

        // 2. Fail-closed Owner Auth Gate
        if (isset(self::PUBLIC_ALLOWLIST[$routeKey])) {
            return;
        }

        // Require active authenticated owner session (throws 401 OWNER_AUTH_REQUIRED)
        $this->ownerAuth->requireAuthenticated(
            $request->isHttps,
            $request->clientIp,
            $request->header('user-agent') ?? ''
        );

        // 3. Mandatory X-CSRF-Token on all authenticated mutating routes
        if ($request->isMutating() && !isset(self::CSRF_EXEMPT_MUTATING[$routeKey])) {
            $csrfHeader = $request->header('x-csrf-token');
            if (!$this->ownerAuth->verifyCsrfToken($csrfHeader)) {
                throw new HttpException(403, 'CSRF_TOKEN_INVALID', 'Invalid or missing CSRF token');
            }
        }

        // 4. Immediately release PHP session file lock on read-only requests to prevent lock DoS (T6)
        if (!$request->isMutating()) {
            $this->ownerAuth->releaseSessionLock();
        }
    }

    private function enforceJsonContentType(Request $request): void
    {
        $contentType = $request->header('content-type');
        if ($contentType === null) {
            throw new HttpException(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
        }

        $baseType = strtolower(trim(explode(';', $contentType, 2)[0]));
        if ($baseType !== 'application/json') {
            throw new HttpException(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type must be application/json');
        }
    }

    private function enforceHostHeader(Request $request): void
    {
        $expectedHostPort = $this->config->getAppHostPort();
        if ($expectedHostPort === null) {
            return;
        }

        $rawHost = $request->header('host');
        if ($rawHost === null || trim($rawHost) === '') {
            return;
        }

        $normalizedHost = $this->normalizeHostHeader($rawHost, $request->isHttps);
        if ($normalizedHost === null) {
            throw new HttpException(400, 'INVALID_HOST', 'Invalid Host header');
        }

        $allowedHosts = [$expectedHostPort];
        if ($this->config->isDevelopment()) {
            $loopbackAlt = self::loopbackEquivalentHost($expectedHostPort);
            if ($loopbackAlt !== null) {
                $allowedHosts[] = $loopbackAlt;
            }
        }

        if (!in_array($normalizedHost, $allowedHosts, true)) {
            throw new HttpException(400, 'INVALID_HOST', 'Host header does not match configured APP_URL');
        }
    }

    private function normalizeHostHeader(string $rawHost, bool $isHttps): ?string
    {
        $trimmed = strtolower(trim($rawHost));
        if ($trimmed === '' || preg_match('/\s|[@\/\\\\]/', $trimmed) === 1) {
            return null;
        }

        $parts = parse_url('http://' . $trimmed);
        if (!is_array($parts) || empty($parts['host'])) {
            return null;
        }

        $host = strtolower((string) $parts['host']);
        $port = isset($parts['port']) ? (int) $parts['port'] : null;
        if ($port !== null && ($port < 1 || $port > 65535)) {
            return null;
        }

        $isDefaultPort = ($isHttps && $port === 443) || (!$isHttps && $port === 80);
        return ($port !== null && !$isDefaultPort)
            ? sprintf('%s:%d', $host, $port)
            : $host;
    }

    private static function loopbackEquivalentHost(string $hostPort): ?string
    {
        if (str_starts_with($hostPort, '127.0.0.1')) {
            return 'localhost' . substr($hostPort, strlen('127.0.0.1'));
        }
        if (str_starts_with($hostPort, 'localhost')) {
            return '127.0.0.1' . substr($hostPort, strlen('localhost'));
        }
        return null;
    }

    private function enforceSameOriginHeaders(Request $request): void
    {
        $secFetchSite = $request->header('sec-fetch-site');
        if ($secFetchSite !== null) {
            $normalizedFetchSite = strtolower(trim($secFetchSite));
            if ($normalizedFetchSite === 'cross-site') {
                throw new HttpException(403, 'FORBIDDEN_ORIGIN', 'Cross-site requests are not allowed');
            }
        }

        $origin = $request->header('origin');
        if ($origin !== null && trim($origin) !== '') {
            $normalizedOrigin = Config::extractOrigin(trim($origin));
            if ($normalizedOrigin === null) {
                throw new HttpException(403, 'FORBIDDEN_ORIGIN', 'Invalid Origin header');
            }

            $allowedOrigins = [];
            $appOrigin = $this->config->getAppOrigin();
            if ($appOrigin !== null) {
                $allowedOrigins[] = $appOrigin;
                if ($this->config->isDevelopment()) {
                    $appHostPort = $this->config->getAppHostPort();
                    $altHost = $appHostPort !== null ? self::loopbackEquivalentHost($appHostPort) : null;
                    if ($altHost !== null) {
                        $scheme = str_starts_with($appOrigin, 'https://') ? 'https' : 'http';
                        $allowedOrigins[] = $scheme . '://' . $altHost;
                    }
                }
            } elseif ($request->serverOrigin !== '') {
                $allowedOrigins[] = $request->serverOrigin;
            }

            if ($this->config->isDevelopment()) {
                foreach ($this->config->devCorsOrigins as $devOrigin) {
                    $allowedOrigins[] = $devOrigin;
                }
            }

            if (!in_array($normalizedOrigin, $allowedOrigins, true)) {
                throw new HttpException(403, 'FORBIDDEN_ORIGIN', 'Request Origin is not allowed');
            }
        }
    }
}
