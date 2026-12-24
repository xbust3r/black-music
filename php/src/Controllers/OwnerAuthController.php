<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\OwnerAuthService;
use BlackMusic\Services\SecurityLogService;

final class OwnerAuthController
{
    public function __construct(
        private readonly OwnerAuthService $ownerAuth,
        private readonly SecurityLogService $securityLog,
    ) {}

    public function status(Request $request): Response
    {
        $status = $this->ownerAuth->getStatus(
            $request->isHttps,
            $request->clientIp,
            $request->header('user-agent') ?? ''
        );
        $this->ownerAuth->releaseSessionLock();
        return Response::json($status);
    }

    public function setup(Request $request): Response
    {
        $body = $request->json();
        $rememberMe = false;
        if (array_key_exists('rememberMe', $body)) {
            if (!is_bool($body['rememberMe'])) {
                throw new HttpException(400, 'INVALID_BODY', 'rememberMe must be a boolean');
            }
            $rememberMe = $body['rememberMe'];
        }
        $status = $this->ownerAuth->setupOwner(
            $body['username'] ?? null,
            $body['password'] ?? null,
            $request->isHttps,
            $request->clientIp,
            $request->header('user-agent') ?? '',
            $rememberMe
        );
        $this->ownerAuth->releaseSessionLock();
        return Response::json($status, 201);
    }

    public function login(Request $request): Response
    {
        $body = $request->json();
        $rememberMe = false;
        if (array_key_exists('rememberMe', $body)) {
            if (!is_bool($body['rememberMe'])) {
                throw new HttpException(400, 'INVALID_BODY', 'rememberMe must be a boolean');
            }
            $rememberMe = $body['rememberMe'];
        }
        $status = $this->ownerAuth->login(
            $body['username'] ?? null,
            $body['password'] ?? null,
            $request->clientIp,
            $request->isHttps,
            $request->header('user-agent') ?? '',
            $rememberMe
        );
        $this->ownerAuth->releaseSessionLock();
        return Response::json($status);
    }

    public function logout(Request $request): Response
    {
        $this->ownerAuth->logout($request->isHttps);
        return Response::json(['ok' => true]);
    }

    public function changePassword(Request $request): Response
    {
        $body = $request->json();
        $status = $this->ownerAuth->changePassword(
            $body['currentPassword'] ?? null,
            $body['newPassword'] ?? null,
            $request->clientIp,
            $request->isHttps,
            $request->header('user-agent') ?? ''
        );
        $this->ownerAuth->releaseSessionLock();
        return Response::json($status);
    }

    public function revokeSessions(Request $request): Response
    {
        $body = $request->json();
        $keepCurrent = true;
        if (array_key_exists('keepCurrent', $body)) {
            if (!is_bool($body['keepCurrent'])) {
                throw new HttpException(400, 'INVALID_BODY', 'keepCurrent must be a boolean');
            }
            $keepCurrent = $body['keepCurrent'];
        }

        $result = $this->ownerAuth->revokeAllSessions(
            $keepCurrent,
            $request->clientIp,
            $request->isHttps,
            $request->header('user-agent') ?? ''
        );
        $this->ownerAuth->releaseSessionLock();
        return Response::json($result);
    }

    public function securityLog(Request $request): Response
    {
        $this->ownerAuth->releaseSessionLock();

        $limitParam = $request->queryParam('limit');
        $limit = 50;
        if ($limitParam !== null && trim($limitParam) !== '') {
            if (!is_numeric($limitParam) || (int) $limitParam < 1) {
                throw new HttpException(400, 'INVALID_QUERY', 'limit must be a positive integer');
            }
            $limit = (int) $limitParam;
        }

        return Response::json([
            'events' => $this->securityLog->listRecent($limit),
        ]);
    }
}
