<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '1');

require_once __DIR__ . '/../src/Autoload.php';
BlackMusic\Autoload::register(__DIR__ . '/../src');

require_once __DIR__ . '/TestCase.php';
require_once __DIR__ . '/CryptoTest.php';
require_once __DIR__ . '/OwnerAuthTest.php';
require_once __DIR__ . '/ApiTest.php';

use BlackMusic\Tests\ApiTest;
use BlackMusic\Tests\CryptoTest;
use BlackMusic\Tests\OwnerAuthTest;

$suites = [
    new CryptoTest(),
    new OwnerAuthTest(),
    new ApiTest(),
];

$totalAssertions = 0;
$failed = 0;
$lines = [
    sprintf("Black Music PHP %s Test Suite", PHP_VERSION),
    str_repeat('=', 50),
];

foreach ($suites as $suite) {
    $name = (new ReflectionClass($suite))->getShortName();
    try {
        $suite->run();
        $count = $suite->assertionCount();
        $totalAssertions += $count;
        $lines[] = sprintf("[PASS] %s (%d assertions)", $name, $count);
    } catch (Throwable $e) {
        $failed++;
        $lines[] = sprintf("[FAIL] %s: %s\n%s", $name, $e->getMessage(), $e->getTraceAsString());
    } finally {
        $suite->cleanup();
    }
}

$lines[] = str_repeat('=', 50);
$lines[] = sprintf("Total assertions: %d | Failed suites: %d", $totalAssertions, $failed);

echo implode("\n", $lines) . "\n";

exit($failed > 0 ? 1 : 0);
