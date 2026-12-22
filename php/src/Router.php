<?php
declare(strict_types=1);

namespace BlackMusic;

use BlackMusic\Http\HttpException;
use BlackMusic\Http\Request;
use BlackMusic\Http\Response;

/**
 * Explicit static regex route table. ZERO dynamic file includes or eval.
 */
final class Router
{
    /**
     * @var list<array{method: string, pattern: string, handler: callable(Request, array<string, string>): Response}>
     */
    private array $routes = [];

    /**
     * @param callable(Request, array<string, string>): Response $handler
     */
    public function add(string $method, string $pattern, callable $handler): void
    {
        $this->routes[] = [
            'method' => strtoupper($method),
            'pattern' => $pattern,
            'handler' => $handler,
        ];
    }

    public function dispatch(Request $request): Response
    {
        $pathMatched = false;

        foreach ($this->routes as $route) {
            if (preg_match($route['pattern'], $request->path, $matches) === 1) {
                $pathMatched = true;
                if ($route['method'] === $request->method) {
                    $params = [];
                    foreach ($matches as $key => $val) {
                        if (is_string($key)) {
                            $params[$key] = rawurldecode($val);
                        }
                    }
                    return ($route['handler'])($request, $params);
                }
            }
        }

        if ($pathMatched) {
            throw new HttpException(405, 'METHOD_NOT_ALLOWED', 'HTTP method not allowed for this route');
        }

        throw new HttpException(404, 'NOT_FOUND', 'API endpoint not found');
    }
}
