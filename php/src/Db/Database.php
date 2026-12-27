<?php
declare(strict_types=1);

namespace BlackMusic\Db;

use BlackMusic\Config;
use PDO;
use RuntimeException;

final class Database
{
    private PDO $pdo;

    public function __construct(Config $config)
    {
        self::ensurePrivateDir($config->storageDir);
        self::ensurePrivateDir($config->sessionsDir);
        self::ensurePrivateDir($config->logsDir);

        $pdo = $config->dbDriver === 'mysql'
            ? self::connectMysql($config)
            : self::connectSqlite($config);

        foreach (Schema::statementsForDriver(Dialect::driver($pdo)) as $sql) {
            $pdo->exec($sql);
        }
        Schema::migrate($pdo);

        if ($config->dbDriver === 'sqlite') {
            foreach ([$config->dbPath, $config->dbPath . '-wal', $config->dbPath . '-shm'] as $dbFile) {
                if (is_file($dbFile)) {
                    @chmod($dbFile, 0600);
                }
            }
        }

        $this->pdo = $pdo;
    }

    public function pdo(): PDO
    {
        return $this->pdo;
    }

    public static function connectSqlite(Config $config): PDO
    {
        $pdo = new PDO('sqlite:' . $config->dbPath, null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
        ]);

        $pdo->exec('PRAGMA journal_mode = WAL');
        $pdo->exec('PRAGMA foreign_keys = ON');
        $pdo->exec('PRAGMA busy_timeout = 5000');
        $pdo->exec('PRAGMA synchronous = NORMAL');

        return $pdo;
    }

    public static function connectMysql(Config $config): PDO
    {
        if (!in_array('mysql', PDO::getAvailableDrivers(), true)) {
            throw new RuntimeException('PHP pdo_mysql extension is required when DB_DRIVER=mysql');
        }

        if ($config->dbSocket !== '') {
            $dsn = sprintf(
                'mysql:unix_socket=%s;dbname=%s;charset=%s',
                $config->dbSocket,
                $config->dbDatabase,
                $config->dbCharset
            );
        } else {
            $dsn = sprintf(
                'mysql:host=%s;port=%d;dbname=%s;charset=%s',
                $config->dbHost,
                $config->dbPort,
                $config->dbDatabase,
                $config->dbCharset
            );
        }

        $options = [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_STRINGIFY_FETCHES => false,
            PDO::ATTR_TIMEOUT => 10,
        ];

        if ($config->dbSslCa !== '' && defined('PDO::MYSQL_ATTR_SSL_CA')) {
            $options[PDO::MYSQL_ATTR_SSL_CA] = $config->dbSslCa;
            if (defined('PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT')) {
                $options[PDO::MYSQL_ATTR_SSL_VERIFY_SERVER_CERT] = true;
            }
        }

        $pdo = new PDO($dsn, $config->dbUsername, $config->dbPassword, $options);
        $pdo->exec("SET NAMES {$config->dbCharset} COLLATE {$config->dbCharset}_unicode_ci");
        $pdo->exec("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
        $pdo->exec("SET SESSION time_zone = '+00:00'");

        return $pdo;
    }

    public static function ensurePrivateDir(string $dir): void
    {
        if (!is_dir($dir)) {
            if (!@mkdir($dir, 0700, true) && !is_dir($dir)) {
                throw new RuntimeException('Failed to create private storage directory');
            }
        }
        @chmod($dir, 0700);
    }
}
