<?php
declare(strict_types=1);

namespace BlackMusic\Tests;

use BlackMusic\App;
use BlackMusic\Config;
use RuntimeException;

abstract class TestCase
{
    private int $assertions = 0;

    /** @var list<string> */
    private array $tempDirs = [];

    public function assertionCount(): int
    {
        return $this->assertions;
    }

    protected function assertTrue(bool $condition, string $message = 'Expected condition to be true'): void
    {
        $this->assertions++;
        if (!$condition) {
            throw new RuntimeException('Assertion failed: ' . $message);
        }
    }

    protected function assertFalse(bool $condition, string $message = 'Expected condition to be false'): void
    {
        $this->assertTrue(!$condition, $message);
    }

    protected function assertSame(mixed $expected, mixed $actual, string $message = ''): void
    {
        $this->assertions++;
        if ($expected !== $actual) {
            $detail = sprintf(
                'Expected %s, got %s%s',
                var_export($expected, true),
                var_export($actual, true),
                $message !== '' ? ' (' . $message . ')' : ''
            );
            throw new RuntimeException('Assertion failed: ' . $detail);
        }
    }

    protected function assertNotSame(mixed $notExpected, mixed $actual, string $message = ''): void
    {
        $this->assertions++;
        if ($notExpected === $actual) {
            $detail = sprintf(
                'Expected values not to be identical (%s)%s',
                var_export($actual, true),
                $message !== '' ? ' (' . $message . ')' : ''
            );
            throw new RuntimeException('Assertion failed: ' . $detail);
        }
    }

    protected function assertContains(string $needle, string $haystack, string $message = ''): void
    {
        $this->assertions++;
        if (!str_contains($haystack, $needle)) {
            throw new RuntimeException(sprintf(
                'Assertion failed: Expected string to contain %s%s',
                var_export($needle, true),
                $message !== '' ? ' (' . $message . ')' : ''
            ));
        }
    }

    protected function assertNotContains(string $needle, string $haystack, string $message = ''): void
    {
        $this->assertions++;
        if (str_contains($haystack, $needle)) {
            throw new RuntimeException(sprintf(
                'Assertion failed: Expected string NOT to contain %s%s',
                var_export($needle, true),
                $message !== '' ? ' (' . $message . ')' : ''
            ));
        }
    }

    /**
     * @param class-string<\Throwable> $expectedClass
     */
    protected function assertThrows(string $expectedClass, callable $fn, string $message = ''): \Throwable
    {
        $this->assertions++;
        try {
            $fn();
        } catch (\Throwable $e) {
            if ($e instanceof $expectedClass) {
                return $e;
            }
            throw new RuntimeException(sprintf(
                'Assertion failed: Expected exception %s, got %s (%s)',
                $expectedClass,
                get_class($e),
                $e->getMessage()
            ));
        }
        throw new RuntimeException(sprintf(
            'Assertion failed: Expected exception %s to be thrown%s',
            $expectedClass,
            $message !== '' ? ' (' . $message . ')' : ''
        ));
    }

    protected function createTempStorageDir(): string
    {
        $dir = sys_get_temp_dir() . '/black-music-test-' . bin2hex(random_bytes(8));
        mkdir($dir, 0700, true);
        $this->tempDirs[] = $dir;
        return $dir;
    }

    protected function createTestApp(string $appEnv = 'development', string $appUrl = 'http://127.0.0.1:8080'): App
    {
        $storageDir = $this->createTempStorageDir();
        $publicDir = dirname(__DIR__) . '/public';

        $prevEnv = getenv('APP_ENV');
        $prevUrl = getenv('APP_URL');
        $prevRedirect = getenv('GOOGLE_REDIRECT_URI');
        $prevKey = getenv('APP_ENCRYPTION_KEY');

        putenv('APP_ENV=' . $appEnv);
        putenv('APP_URL=' . $appUrl);
        putenv('GOOGLE_REDIRECT_URI=' . rtrim($appUrl, '/') . '/api/auth/callback');
        putenv('APP_ENCRYPTION_KEY=');

        try {
            $config = Config::fromEnvironment($storageDir, $publicDir);
        } finally {
            putenv($prevEnv === false ? 'APP_ENV' : 'APP_ENV=' . $prevEnv);
            putenv($prevUrl === false ? 'APP_URL' : 'APP_URL=' . $prevUrl);
            putenv($prevRedirect === false ? 'GOOGLE_REDIRECT_URI' : 'GOOGLE_REDIRECT_URI=' . $prevRedirect);
            putenv($prevKey === false ? 'APP_ENCRYPTION_KEY' : 'APP_ENCRYPTION_KEY=' . $prevKey);
        }

        return new App($config);
    }

    protected function resetSession(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            $_SESSION = [];
            session_destroy();
        }
        $_SESSION = [];
        session_id('bmtest' . bin2hex(random_bytes(12)));
    }

    public function cleanup(): void
    {
        $this->resetSession();
        foreach ($this->tempDirs as $dir) {
            self::removeDirectory($dir);
        }
        $this->tempDirs = [];
    }

    private static function removeDirectory(string $dir): void
    {
        if (!is_dir($dir)) {
            return;
        }
        $items = scandir($dir);
        if ($items === false) {
            return;
        }
        foreach ($items as $item) {
            if ($item === '.' || $item === '..') {
                continue;
            }
            $path = $dir . DIRECTORY_SEPARATOR . $item;
            if (is_dir($path)) {
                self::removeDirectory($path);
            } else {
                @unlink($path);
            }
        }
        @rmdir($dir);
    }
}
