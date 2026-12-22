<?php
declare(strict_types=1);

namespace BlackMusic;

final class Autoload
{
    private const PREFIX = 'BlackMusic\\';

    public static function register(string $srcDir): void
    {
        $baseDir = rtrim($srcDir, "/\\") . DIRECTORY_SEPARATOR;

        spl_autoload_register(static function (string $class) use ($baseDir): void {
            if (!str_starts_with($class, self::PREFIX)) {
                return;
            }

            $relative = substr($class, strlen(self::PREFIX));
            // Strictly allow only valid PSR-4 identifier segments
            if (preg_match('/^[A-Za-z_][A-Za-z0-9_]*(\\\\[A-Za-z_][A-Za-z0-9_]*)*$/', $relative) !== 1) {
                return;
            }

            $file = $baseDir . str_replace('\\', DIRECTORY_SEPARATOR, $relative) . '.php';
            if (is_file($file)) {
                require_once $file;
            }
        });
    }
}
