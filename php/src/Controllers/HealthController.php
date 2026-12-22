<?php
declare(strict_types=1);

namespace BlackMusic\Controllers;

use BlackMusic\Http\Request;
use BlackMusic\Http\Response;

final class HealthController
{
    /**
     * Minimal public health check (Astra §2.1: zero PHP version, paths, DB stats, or owner state).
     */
    public function check(Request $request): Response
    {
        return Response::json(['status' => 'ok']);
    }
}
