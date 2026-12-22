<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;
use BlackMusic\Services\OAuthService;
use BlackMusic\Services\OwnerAuthService;
use BlackMusic\Services\SecurityLogService;

final class AuthController
{
    public function __construct(
        private readonly OAuthService $oauth,
        private readonly OwnerAuthService $ownerAuth,
        private readonly SecurityLogService $securityLog,
    ) {}

    public function status(Request $request): Response
    {
        return Response::json($this->oauth->getStatus());
    }

    public function saveConfig(Request $request): Response
    {
        $body = $request->json();
        $status = $this->oauth->saveConfig(
            $body['clientId'] ?? null,
            $body['clientSecret'] ?? null
        );
        return Response::json($status);
    }

    public function authUrl(Request $request): Response
    {
        $ownerId = $this->ownerAuth->currentOwnerId();
        if ($ownerId === null) {
            throw new HttpException(401, 'OWNER_AUTH_REQUIRED', 'Authentication required');
        }
        $url = $this->oauth->generateAuthUrl($ownerId);
        return Response::json(['url' => $url]);
    }

    public function callback(Request $request): Response
    {
        // Astra §2.1: MUST validate active owner session AND single-use DB OAuth state bound to owner_id
        $ownerId = $this->ownerAuth->requireAuthenticated($request->isHttps);
        // Release session lock immediately before cURL token exchange (T6)
        $this->ownerAuth->releaseSessionLock();

        $state = $request->queryParam('state') ?? '';
        $code = $request->queryParam('code') ?? '';
        $oauthError = $request->queryParam('error') ?? '';

        // Always validate and immediately consume single-use state first
        $codeVerifier = $this->oauth->consumeState($state, $ownerId);

        if ($oauthError !== '') {
            return Response::redirect('/settings?auth=error&reason=access_denied', 302);
        }

        if ($code === '' || strlen($code) > 2048) {
            throw new HttpException(400, 'MISSING_OAUTH_CODE', 'Missing or invalid OAuth authorization code');
        }

        try {
            $this->oauth->exchangeCode($code, $codeVerifier);
            $this->securityLog->record(
                'oauth_connected',
                $request->clientIp,
                $request->header('user-agent') ?? ''
            );
            return Response::redirect('/settings?auth=success', 302);
        } catch (\Throwable) {
            return Response::redirect('/settings?auth=error&reason=exchange_failed', 302);
        }
    }

    public function logout(Request $request): Response
    {
        $body = $request->json();
        $clearCredentials = ($body['clearCredentials'] ?? false) === true;
        // Release session lock before external Google token revocation call (T6)
        $this->ownerAuth->releaseSessionLock();
        $status = $this->oauth->logout($clearCredentials);
        $this->securityLog->record(
            'oauth_disconnected',
            $request->clientIp,
            $request->header('user-agent') ?? ''
        );
        return Response::json($status);
    }
}
