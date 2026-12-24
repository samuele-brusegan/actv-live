<?php

class GtfsUpdateManager
{
    private const DEFAULT_URL = 'https://actv.avmspa.it/sites/default/files/attachments/opendata/automobilistico/actv_aut.zip';
    private const CRON_MARKER_START = '# BEGIN BUSSOLA GTFS UPDATE';
    private const CRON_MARKER_END = '# END BUSSOLA GTFS UPDATE';
    // Distanza minima tra due avvii automatici (riallineamento o cambio feed):
    // evita di rilanciare a ogni richiesta/tick se l'import fallisce.
    private const AUTO_TRIGGER_COOLDOWN = 1800;
    // Se i cambi feed sono periodici, il controllo HEAD si concentra nella
    // finestra che precede il cambio atteso invece di girare a ogni tick.
    private const CHANGE_CHECK_LEAD = 21600;
    // Intervalli (giorni) entro cui una sequenza di cambi e' considerata periodica.
    private const PERIODIC_MIN_DAYS = 5;
    private const PERIODIC_MAX_DAYS = 9;
    private const TABLE_FILES = [
        'routes' => 'routes.txt',
        'trips' => 'trips.txt',
        'stops' => 'stops.txt',
        'stop_times' => 'stop_times.txt',
        'calendar' => 'calendar.txt',
        'calendar_dates' => 'calendar_dates.txt',
        'shapes' => 'shapes.txt',
    ];
    private const GTFS_ID_COLUMNS = [
        'routes' => ['route_id', 'agency_id'],
        'trips' => ['route_id', 'service_id', 'trip_id', 'block_id', 'shape_id'],
        'stops' => ['stop_id', 'stop_code', 'zone_id', 'parent_station'],
        'stop_times' => ['trip_id', 'stop_id'],
        'calendar' => ['service_id'],
        'calendar_dates' => ['service_id'],
        'shapes' => ['shape_id'],
        'shapes_refined' => ['shape_id'],
    ];

    private string $runtimeDir;
    private string $configFile;
    private string $stateFile;
    private string $lockFile;
    private string $logFile;

    public function __construct()
    {
        $this->runtimeDir = BASE_PATH . '/data/gtfs-update';
        $this->configFile = $this->runtimeDir . '/config.json';
        $this->stateFile = $this->runtimeDir . '/state.json';
        $this->lockFile = $this->runtimeDir . '/update.lock';
        $this->logFile = $this->runtimeDir . '/update.log';
        if (!is_dir($this->runtimeDir)) {
            mkdir($this->runtimeDir, 0777, true);
        }
        @chmod($this->runtimeDir, 0777);
    }

    public function getConfig(): array
    {
        return array_merge([
            'enabled' => false,
            'weekday' => 1,
            'time' => '03:00:00',
            'last_scheduled_week' => null,
            // Riallineamento automatico quando i trip_id del feed realtime non
            // corrispondono alla release del GTFS statico pubblicato.
            'auto_realign' => true,
            'seen_feed_modified' => null,
            'change_times' => [],
        ], $this->normalizeConfig($this->readJson($this->configFile)));
    }

    public function saveConfig(array $input): array
    {
        $previous = $this->getConfig();
        $config = $previous;
        $config['enabled'] = filter_var($input['enabled'] ?? false, FILTER_VALIDATE_BOOLEAN);
        if (array_key_exists('auto_realign', $input)) {
            $config['auto_realign'] = filter_var($input['auto_realign'], FILTER_VALIDATE_BOOLEAN);
        }
        $weekday = (int) ($input['weekday'] ?? 1);
        $config['weekday'] = max(1, min(7, $weekday));
        $time = (string) ($input['time'] ?? '03:00:00');
        $config['time'] = preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/', $time)
            ? $time
            : '03:00:00';
        $this->writeJson($this->configFile, $config);
        try {
            $this->syncCron($config);
        } catch (Throwable $e) {
            $this->writeJson($this->configFile, $previous);
            throw $e;
        }
        return $config;
    }

    public function syncCron(?array $config = null): array
    {
        $config ??= $this->getConfig();
        $crontab = $this->resolveCrontabBinary();
        if ($crontab === null) {
            throw new RuntimeException('Comando crontab non disponibile.');
        }

        [$listStatus, $current, $listError] = $this->runProcess([$crontab, '-l']);
        if ($listStatus !== 0) {
            $noCrontab = stripos($listError, 'no crontab') !== false;
            if (!$noCrontab) {
                throw new RuntimeException('Impossibile leggere il crontab: ' . trim($listError));
            }
            $current = '';
        }

        $updated = $this->removeManagedCronBlock($current);
        $expression = null;
        if (!empty($config['enabled'])) {
            $php = $this->resolvePhpCliBinary();
            if ($php === null) {
                throw new RuntimeException('PHP CLI non trovato per la pianificazione cron.');
            }
            // Il tick gira spesso: decide lui quando avviare davvero
            // l'aggiornamento (cambio versione del feed o schedule settimanale
            // come rete di sicurezza), cosi' l'import avviene quando la
            // versione pubblicata cambia e non a un orario fisso.
            $script = BASE_PATH . '/scripts/gtfs_update_tick.php';
            $log = $this->runtimeDir . '/cron.log';
            $expression = '*/10 * * * *';
            $command = implode(' ', [
                escapeshellarg($php),
                escapeshellarg($script),
                '>>',
                escapeshellarg($log),
                '2>&1',
            ]);
            $block = self::CRON_MARKER_START . "\n" .
                "CRON_TZ=UTC\n" .
                $expression . ' ' . $command . "\n" .
                self::CRON_MARKER_END . "\n";
            $updated = rtrim($updated) . ($updated === '' ? '' : "\n\n") . $block;
        }

        [$installStatus, , $installError] = $this->runProcess([$crontab, '-'], $updated);
        if ($installStatus !== 0) {
            throw new RuntimeException('Impossibile aggiornare il crontab: ' . trim($installError));
        }

        return [
            'enabled' => !empty($config['enabled']),
            'expression' => $expression,
        ];
    }

    private function removeManagedCronBlock(string $crontab): string
    {
        $pattern = '/^' . preg_quote(self::CRON_MARKER_START, '/') . '\R.*?^' .
            preg_quote(self::CRON_MARKER_END, '/') . '\R?/ms';
        return preg_replace($pattern, '', $crontab) ?? $crontab;
    }

    private function normalizeConfig(array $config): array
    {
        if (isset($config['time']) && preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $config['time'])) {
            $config['time'] .= ':00';
        }
        return $config;
    }

    private function resolveCrontabBinary(): ?string
    {
        foreach (['/usr/bin/crontab', '/usr/local/bin/crontab'] as $candidate) {
            if (is_file($candidate) && is_executable($candidate)) return $candidate;
        }
        return null;
    }

    private function runProcess(array $command, string $input = ''): array
    {
        $pipes = [];
        $process = proc_open($command, [
            0 => ['pipe', 'r'],
            1 => ['pipe', 'w'],
            2 => ['pipe', 'w'],
        ], $pipes);
        if (!is_resource($process)) {
            throw new RuntimeException('Impossibile eseguire il comando di sistema.');
        }

        fwrite($pipes[0], $input);
        fclose($pipes[0]);
        $output = stream_get_contents($pipes[1]);
        $error = stream_get_contents($pipes[2]);
        fclose($pipes[1]);
        fclose($pipes[2]);

        return [proc_close($process), $output, $error];
    }

    public function getState(): array
    {
        $state = array_merge([
            'status' => 'idle',
            'trigger' => null,
            'started_at' => null,
            'finished_at' => null,
            'updated_at' => null,
            'feed_url' => null,
            'feed_last_modified' => null,
            'error' => null,
            'failure' => null,
            'current_task' => null,
            'workspace' => null,
            'tasks' => [],
            'stats' => [],
        ], $this->readJson($this->stateFile));
        $state['running'] = $this->isRunning();
        if (!$state['running'] && $state['status'] === 'running') {
            $state['status'] = 'failed';
            $state['error'] = $state['error'] ?: 'Il processo non è più attivo.';
            $state['failure'] ??= [
                'type' => 'PROCESS_EXITED',
                'message' => $state['error'],
                'task' => $state['current_task'] ?? null,
                'memory' => null,
                'workspace' => $state['workspace'] ?? null,
            ];
        }
        return $state;
    }

    public function getOverview(): array
    {
        $database = [];
        try {
            $pdo = $this->connectPdo();
            $tables = array_merge(array_keys(self::TABLE_FILES), ['shapes_refined']);
            $placeholders = implode(',', array_fill(0, count($tables), '?'));
            $stmt = $pdo->prepare(
                "SELECT TABLE_NAME, TABLE_ROWS
                 FROM information_schema.TABLES
                 WHERE TABLE_SCHEMA = ? AND TABLE_NAME IN ($placeholders)"
            );
            $stmt->execute(array_merge([ENV['DB_NAME']], $tables));
            foreach ($stmt->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $database[$row['TABLE_NAME']] = (int) $row['TABLE_ROWS'];
            }
        } catch (Throwable $e) {
            $database['error'] = $e->getMessage();
        }

        $root = defined('PLANNER_DATA_ROOT') ? PLANNER_DATA_ROOT : BASE_PATH . '/data';
        $cacheFile = $root . '/gtfs/cache/stops.json';
        $navCacheFile = $root . '/gtfs/cache/navigation/stops.json';
        $config = $this->getConfig();
        $expectedChange = self::expectedNextChange((array) ($config['change_times'] ?? []));
        return [
            'config' => $config,
            'state' => $this->getState(),
            'database' => $database,
            'releases' => [
                'automobilistico' => $this->staticRelease('automobilistico'),
                'navigation' => $this->staticRelease('navigation'),
                'seen_feed_modified' => $config['seen_feed_modified'] ?? null,
                'expected_next_change' => $expectedChange ? date(DATE_ATOM, $expectedChange) : null,
            ],
            'cache_updated_at' => is_file($cacheFile) ? date(DATE_ATOM, filemtime($cacheFile)) : null,
            'navigation_cache_updated_at' => is_file($navCacheFile) ? date(DATE_ATOM, filemtime($navCacheFile)) : null,
            'log_tail' => $this->tailLog(30),
        ];
    }

    public function isRunning(): bool
    {
        $handle = fopen($this->lockFile, 'c+');
        if (!$handle) return false;
        $available = flock($handle, LOCK_EX | LOCK_NB);
        if ($available) flock($handle, LOCK_UN);
        fclose($handle);
        return !$available;
    }

    public function start(string $trigger = 'manual'): array
    {
        if (defined('PLANNER_DATA_ROOT') && PLANNER_DATA_ROOT !== BASE_PATH . '/data') {
            return ['started' => false, 'message' => 'Aggiorna il GTFS sull’installazione che pubblica i dati condivisi.'];
        }
        if ($this->isRunning()) {
            return ['started' => false, 'message' => 'Aggiornamento già in esecuzione.'];
        }

        $php = $this->resolvePhpCliBinary();
        if ($php === null) {
            return [
                'started' => false,
                'message' => 'PHP CLI non trovato. Configurare GTFS_PHP_CLI con il percorso del binario php.',
            ];
        }
        $script = BASE_PATH . '/scripts/update_gtfs.php';
        $command = escapeshellarg($php) . ' ' . escapeshellarg($script) .
            ' --trigger=' . escapeshellarg($trigger) .
            ' >> ' . escapeshellarg($this->logFile) . ' 2>&1 &';
        exec($command);
        usleep(150000);

        return [
            'started' => $this->isRunning(),
            'message' => $this->isRunning()
                ? 'Aggiornamento avviato.'
                : 'Impossibile avviare il processo in background.',
        ];
    }

    private function resolvePhpCliBinary(): ?string
    {
        $configured = trim((string) (ENV['GTFS_PHP_CLI'] ?? ''));
        $candidates = array_filter([
            $configured,
            defined('PHP_BINDIR') ? PHP_BINDIR . '/php' : null,
            PHP_BINARY ? dirname(PHP_BINARY) . '/php' : null,
            PHP_BINARY ?: null,
            '/usr/local/bin/php',
            '/usr/bin/php',
        ]);

        foreach (array_unique($candidates) as $candidate) {
            if (!is_file($candidate) || !is_executable($candidate)) continue;

            $output = [];
            $status = 1;
            exec(
                escapeshellarg($candidate) . ' -r ' .
                escapeshellarg('exit(PHP_SAPI === "cli" ? 0 : 1);') .
                ' 2>/dev/null',
                $output,
                $status
            );
            if ($status === 0) return $candidate;
        }

        return null;
    }

    public function run(string $trigger = 'manual'): int
    {
        if (defined('PLANNER_DATA_ROOT') && PLANNER_DATA_ROOT !== BASE_PATH . '/data') return 2;
        $lock = fopen($this->lockFile, 'c+');
        if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
            return 2;
        }

        $workspace = $this->runtimeDir . '/work-' . date('Ymd-His') . '-' . getmypid();
        $extractDir = $workspace . '/feed';
        $cacheDir = $workspace . '/cache';
        mkdir($extractDir, 0775, true);
        mkdir($cacheDir, 0775, true);

        $tasks = [
            ['id' => 'download', 'name' => 'Download GTFS più recente', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'extract', 'name' => 'Estrazione archivio', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'cache', 'name' => 'Creazione cache JSON', 'current' => 0, 'total' => 5, 'status' => 'pending'],
            ['id' => 'import_routes', 'name' => 'Import linee', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_trips', 'name' => 'Import corse', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_stops', 'name' => 'Import fermate', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_stop_times', 'name' => 'Import orari fermate', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_calendar', 'name' => 'Import calendario', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_calendar_dates', 'name' => 'Import eccezioni calendario', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'import_shapes', 'name' => 'Import shape GTFS', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'data_url', 'name' => 'Compilazione data_url fermate', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'shapes', 'name' => 'Creazione shapes_refined e ID', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'validate', 'name' => 'Validazione dati', 'current' => 0, 'total' => count(self::TABLE_FILES), 'status' => 'pending'],
            ['id' => 'publish', 'name' => 'Pubblicazione atomica', 'current' => 0, 'total' => 1, 'status' => 'pending'],
            ['id' => 'navigation', 'name' => 'Aggiornamento feed navigazione', 'current' => 0, 'total' => 2, 'status' => 'pending'],
        ];
        $state = [
            'status' => 'running',
            'trigger' => $trigger,
            'started_at' => date(DATE_ATOM),
            'finished_at' => null,
            'updated_at' => date(DATE_ATOM),
            'feed_url' => null,
            'feed_last_modified' => null,
            'error' => null,
            'failure' => null,
            'workspace' => $workspace,
            'tasks' => $tasks,
            'stats' => [],
        ];
        $this->writeJson($this->stateFile, $state);
        $pdo = null;
        $staging = [];
        $shutdownHandled = false;
        register_shutdown_function(function () use (&$state, &$shutdownHandled, $workspace): void {
            if ($shutdownHandled) return;
            $lastError = error_get_last();
            if (!$lastError || !in_array($lastError['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) return;

            $state['status'] = 'failed';
            $state['error'] = 'Errore fatale durante l\'aggiornamento GTFS: ' . $lastError['message'];
            $state['failure'] = $this->failureDetails($state, $lastError);
            $state['finished_at'] = date(DATE_ATOM);
            foreach ($state['tasks'] as &$task) {
                if ($task['status'] === 'running') $task['status'] = 'failed';
            }
            unset($task);
            $state['workspace'] = $workspace;
            $this->writeState($state);
            $this->appendDiagnostic('FATAL ' . json_encode($state['failure'], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
        });

        try {
            $feed = $this->selectFeed();
            $state['feed_url'] = $feed['url'];
            $state['feed_last_modified'] = $feed['last_modified'];
            $zipFile = $workspace . '/gtfs.zip';

            $this->setTask($state, 'download', 'running');
            $this->download($feed['url'], $zipFile);
            $this->setTask($state, 'download', 'completed', 1);

            $this->setTask($state, 'extract', 'running');
            $this->extractArchive($zipFile, $extractDir);
            self::checkCalendar($extractDir);
            $this->setTask($state, 'extract', 'completed', 1);

            $this->setTask($state, 'cache', 'running');
            require_once BASE_PATH . '/app/services/GTFSParser.php';
            $parser = new GTFSParser($extractDir, $cacheDir);
            $this->setTaskDetail($state, 'cache', 'parseStops()');
            $parser->parseStops();
            $this->advanceTask($state, 'cache');
            $this->setTaskDetail($state, 'cache', 'parseRoutes()');
            $parser->parseRoutes();
            $this->advanceTask($state, 'cache');
            $this->setTaskDetail($state, 'cache', 'parseTrips()');
            $parser->parseTrips();
            $this->advanceTask($state, 'cache');
            $this->setTaskDetail($state, 'cache', 'parseStopTimes() - lettura e suddivisione per route');
            $parser->parseStopTimes();
            $this->advanceTask($state, 'cache');
            $this->setTaskDetail($state, 'cache', 'parseShapes()');
            $parser->parseShapes();
            $this->setTask($state, 'cache', 'completed', 5);

            $pdo = $this->connectPdo();
            $staging = $this->createStagingTables($pdo);
            foreach (self::TABLE_FILES as $table => $file) {
                $taskId = 'import_' . $table;
                $csvFile = $extractDir . '/' . $file;
                if ($table === 'calendar_dates' && !is_file($csvFile)) {
                    $state['stats'][$table] = 0;
                    $this->setTaskProgress($state, $taskId, 'completed', 0, 1);
                    continue;
                }
                $totalRows = max(1, $this->countCsvRows($csvFile));
                $this->setTaskProgress($state, $taskId, 'running', 0, $totalRows);
                $count = $this->importCsv(
                    $pdo,
                    $staging[$table],
                    $csvFile,
                    function ($current) use (&$state, $taskId, $totalRows) {
                        $this->setTaskProgress($state, $taskId, 'running', $current, $totalRows);
                    }
                );
                $state['stats'][$table] = $count;
                $this->setTaskProgress($state, $taskId, 'completed', $count, $totalRows);
            }

            $this->setTask($state, 'data_url', 'running');
            $state['stats']['data_url_updated'] = $this->populateDataUrls($pdo, $staging['stops']);
            $this->setTask($state, 'data_url', 'completed', 1);

            $this->setTask($state, 'shapes', 'running');
            $this->populateRefinedShapes($pdo, $staging['shapes'], $staging['shapes_refined']);
            $this->setTask($state, 'shapes', 'completed', 1);

            $this->setTask($state, 'validate', 'running');
            foreach (self::TABLE_FILES as $table => $_file) {
                $count = (int) $pdo->query("SELECT COUNT(*) FROM `{$staging[$table]}`")->fetchColumn();
                if ($count === 0 && $table !== 'calendar_dates') {
                    throw new RuntimeException("La tabella $table è vuota.");
                }
                $this->advanceTask($state, 'validate');
            }
            $this->setTask($state, 'validate', 'completed', count(self::TABLE_FILES));

            $this->setTask($state, 'publish', 'running');
            $backups = $this->publishTables($pdo, $staging);
            try {
                $this->publishCache($cacheDir);
                // Pubblica anche i .txt grezzi: il planner dei percorsi legge
                // calendar.txt/calendar_dates.txt da data/gtfs/ e un feed
                // scaduto produce zero connessioni ("Nessun percorso trovato").
                $this->publishRawFeed($extractDir);
            } catch (Throwable $publishError) {
                $this->rollbackTables($pdo, $backups);
                throw $publishError;
            }
            $this->dropTableBackups($pdo, $backups);
            $this->setTask($state, 'publish', 'completed', 1);

            $this->setTask($state, 'navigation', 'running');
            try {
                $this->setTaskDetail($state, 'navigation', 'Download e parsing feed navigazione');
                $navData = $workspace . '/navigation';
                $navCache = $workspace . '/nav-cache';
                $navParser = new GTFSParser($navData, $navCache, 'navigation');
                $navParser->downloadGTFS();
                self::checkCalendar($navData);
                $navParser->parseExtracted();
                $this->publishNavigation($navData, $navCache);
                $this->advanceTask($state, 'navigation');

                $this->setTask($state, 'navigation', 'completed', 2);
            } catch (Throwable $navError) {
                // Il feed navigazione è indipendente: un suo errore non deve
                // invalidare l'aggiornamento automobilistico già pubblicato.
                $state['stats']['navigation_error'] = $navError->getMessage();
                $this->setTask($state, 'navigation', 'failed');
                $this->appendDiagnostic('NAV FAIL ' . $navError->getMessage());
            }

            // Even when the water feed is unavailable, the bus feed has
            // changed. Warm both days using the last published water data.
            require_once BASE_PATH . '/app/services/ConnectionCacheBuilder.php';
            $plannerCache = new ConnectionCacheBuilder();
            $today = new DateTimeImmutable('today', new DateTimeZone('Europe/Rome'));
            foreach ([$today, $today->modify('+1 day')] as $date) {
                $plannerCache->ensure($date->format('Y-m-d'));
            }

            $state['status'] = 'completed';
            $state['finished_at'] = date(DATE_ATOM);
            $this->writeState($state);
            if ($pdo instanceof PDO) $this->dropStagingTables($pdo, $staging);
            $this->removeTree($workspace);
            $shutdownHandled = true;
            flock($lock, LOCK_UN);
            fclose($lock);
            return 0;
        } catch (Throwable $e) {
            $state['status'] = 'failed';
            $state['error'] = $e->getMessage();
            $state['failure'] = $this->failureDetails($state, $e);
            $state['finished_at'] = date(DATE_ATOM);
            foreach ($state['tasks'] as &$task) {
                if ($task['status'] === 'running') $task['status'] = 'failed';
            }
            unset($task);
            $this->appendDiagnostic('FAIL ' . json_encode($state['failure'], JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE));
            $this->writeState($state);
            if ($pdo instanceof PDO) $this->dropStagingTables($pdo, $staging);
            $this->removeTree($workspace);
            $shutdownHandled = true;
            flock($lock, LOCK_UN);
            fclose($lock);
            return 1;
        }
    }

    public function runScheduledIfDue(): bool {
        // Leggo la gonfigurazione
        $config = $this->getConfig();
        if (!$config['enabled']) return false;

        $now = new DateTimeImmutable('now', new DateTimeZone('UTC'));

        // Se non è il giorno corretto o l'orario non è arrivato, non faccio nulla
        if ((int) $now->format('N') !== (int) $config['weekday']) return false;
        if ($now->format('H:i:s') < $config['time']) return false;
        // Prendo il numero della settimana corrente
        $week = $now->format('o-W');
        // Se è già stato eseguito questa settimana, non faccio nulla
        if ($config['last_scheduled_week'] === $week) return false;

        $result = $this->start('scheduled');
        if ($result['started']) {
            $config['last_scheduled_week'] = $week;
            $this->writeJson($this->configFile, $config);
            return true;
        }
        return false;
    }

    /**
     * Invocato dal cron ogni pochi minuti. Avvia l'aggiornamento quando il
     * feed pubblicato e' cambiato (Last-Modified diverso da quello importato)
     * e, come rete di sicurezza, quando scatta la pianificazione settimanale.
     */
    public function tick(): array
    {
        $result = ['feed_change' => false, 'scheduled' => false, 'started' => false];
        if (defined('PLANNER_DATA_ROOT') && PLANNER_DATA_ROOT !== BASE_PATH . '/data') return $result;
        if ($this->feedVersionChanged()) {
            $result['feed_change'] = true;
            $result['started'] = $this->startAutoUpdate('feed-change');
        }
        if ($this->runScheduledIfDue()) {
            $result['scheduled'] = true;
            $result['started'] = true;
        }
        // Last-Modified can remain unchanged after a transient failure.
        if (!$result['started'] && $this->getConfig()['enabled']) {
            $state = $this->readJson($this->stateFile);
            $failed = ($state['status'] ?? '') === 'failed' || isset($state['stats']['navigation_error']);
            $finished = strtotime($state['finished_at'] ?? '') ?: 0;
            if ($failed && $finished && time() - $finished >= 6 * 3600 && !$this->isRunning()) {
                $result['started'] = $this->start('retry')['started'];
            }
        }
        return $result;
    }

    /**
     * True se il feed pubblicato e' piu' recente di quello importato.
     * Registra in config il Last-Modified osservato e gli orari dei cambi:
     * se risultano periodici, il controllo HEAD si posiziona sulla finestra
     * del cambio atteso anziche' girare a ogni tick.
     */
    private function feedVersionChanged(): bool
    {
        $config = $this->getConfig();
        if (empty($config['enabled'])) return false;
        $expected = self::expectedNextChange((array) ($config['change_times'] ?? []));
        if ($expected !== null && time() < $expected - self::CHANGE_CHECK_LEAD) return false;
        try {
            $feed = $this->selectFeed();
        } catch (Throwable $e) {
            return false;
        }
        $seen = (string) ($config['seen_feed_modified'] ?? '');
        $current = (string) ($feed['last_modified'] ?? '');
        if ($current === '' || $current === $seen) return false;

        $config['seen_feed_modified'] = $current;
        $times = array_values(array_unique(array_map('intval', (array) ($config['change_times'] ?? []))));
        if ($feed['timestamp'] > 0 && !in_array($feed['timestamp'], $times, true)) {
            $times[] = $feed['timestamp'];
            $config['change_times'] = array_slice($times, -12);
        }
        $this->writeJson($this->configFile, $config);

        // La versione appena pubblicata va importata solo se non e' gia'
        // quella caricata dall'ultimo aggiornamento riuscito.
        $imported = strtotime((string) ($this->getState()['feed_last_modified'] ?? '')) ?: 0;
        return $feed['timestamp'] > $imported;
    }

    /**
     * Timestamp previsto del prossimo cambio feed, o null se i cambi osservati
     * non sono periodici (o troppo pochi per giudicare).
     */
    public static function expectedNextChange(array $changeTimes): ?int
    {
        $times = array_values(array_unique(array_map('intval', $changeTimes)));
        sort($times);
        if (count($times) < 3) return null;
        $intervals = [];
        for ($i = 1; $i < count($times); $i++) {
            $intervals[] = $times[$i] - $times[$i - 1];
        }
        foreach ($intervals as $interval) {
            if ($interval < self::PERIODIC_MIN_DAYS * 86400 || $interval > self::PERIODIC_MAX_DAYS * 86400) {
                return null;
            }
        }
        sort($intervals);
        return $times[count($times) - 1] + $intervals[intdiv(count($intervals), 2)];
    }

    /** Release GTFS contenuta in un trip_id (AUT_ACTV_801_8140 -> '801'). */
    public static function tripRelease(?string $tripId): ?string
    {
        return preg_match('/_(\d+)_\d+$/', (string) $tripId, $m) ? $m[1] : null;
    }

    /**
     * Release del GTFS statico pubblicato per il servizio: letta dalla prima
     * chiave di trips.json (bastano pochi KB), con fallback sul DB.
     */
    public function staticRelease(string $service = 'automobilistico'): ?string
    {
        $tripsFile = BASE_PATH . '/data/gtfs/cache' . ($service === 'navigation' ? '/navigation' : '') . '/trips.json';
        if (is_file($tripsFile)) {
            $head = (string) @file_get_contents($tripsFile, false, null, 0, 8192);
            if (preg_match('/"([^"]+)"\s*:/', $head, $m)) {
                $release = self::tripRelease($m[1]);
                if ($release !== null) return $release;
            }
        }
        try {
            $row = $this->connectPdo()->query('SELECT trip_id FROM trips LIMIT 1')->fetch(PDO::FETCH_ASSOC);
            return self::tripRelease($row['trip_id'] ?? null);
        } catch (Throwable $e) {
            return null;
        }
    }

    /**
     * Avvia un riallineamento quando i trip_id del feed realtime appartengono
     * a una release diversa dal GTFS statico: in quella condizione ogni match
     * per suffisso attribuisce al mezzo linea e destinazione di un'altra corsa.
     */
    public function maybeAutoRealign(string $service, array $feedTripIds): array
    {
        if (defined('PLANNER_DATA_ROOT') && PLANNER_DATA_ROOT !== BASE_PATH . '/data') {
            return ['started' => false, 'reason' => 'shared-data'];
        }
        if (!($this->getConfig()['auto_realign'] ?? true)) {
            return ['started' => false, 'reason' => 'disabled'];
        }
        $counts = [];
        foreach ($feedTripIds as $id) {
            $release = self::tripRelease($id);
            if ($release !== null) $counts[$release] = ($counts[$release] ?? 0) + 1;
        }
        if (!$counts) return ['started' => false, 'reason' => 'no-trip-ids'];
        arsort($counts);
        $feedRelease = (string) array_key_first($counts);
        $staticRelease = $this->staticRelease($service);
        if ($staticRelease === null || $staticRelease === $feedRelease) {
            return ['started' => false, 'reason' => 'aligned'];
        }
        if (!$this->claimAutoTrigger()) {
            return ['started' => false, 'reason' => 'cooldown'];
        }
        try {
            require_once BASE_PATH . '/app/services/Logger.php';
            Logger::log('GTFS', "Disallineamento GTFS ($service): feed release $feedRelease, statico $staticRelease - avvio riallineamento", __FILE__, __LINE__, null, [
                'service' => $service,
                'feed_release' => $feedRelease,
                'static_release' => $staticRelease,
            ]);
        } catch (Throwable $e) {
            // Il log e' accessorio: non deve bloccare il riallineamento.
        }
        $started = $this->start('auto-realign-' . $service);
        return [
            'started' => (bool) ($started['started'] ?? false),
            'reason' => $started['message'] ?? null,
            'feed_release' => $feedRelease,
            'static_release' => $staticRelease,
        ];
    }

    /** Cooldown condiviso tra tutti gli avvii automatici. */
    private function claimAutoTrigger(): bool
    {
        if ($this->isRunning()) return false;
        $file = $this->runtimeDir . '/auto-trigger.json';
        $info = $this->readJson($file);
        if (time() - (int) ($info['ts'] ?? 0) < self::AUTO_TRIGGER_COOLDOWN) return false;
        $this->writeJson($file, ['ts' => time(), 'at' => date(DATE_ATOM)]);
        return true;
    }

    private function startAutoUpdate(string $trigger): bool
    {
        if (!$this->claimAutoTrigger()) return false;
        $started = $this->start($trigger);
        if (!($started['started'] ?? false)) return false;
        // La settimana risulta gia' servita: la rete di sicurezza settimanale
        // non deve rilanciare un aggiornamento fatto sul cambio versione.
        $config = $this->getConfig();
        $config['last_scheduled_week'] = (new DateTimeImmutable('now', new DateTimeZone('UTC')))->format('o-W');
        $this->writeJson($this->configFile, $config);
        return true;
    }

    private function selectFeed(): array
    {
        $configured = ENV['GTFS_URLS'] ?? ENV['GTFS_URL'] ?? self::DEFAULT_URL;
        $urls = array_values(array_filter(array_map('trim', explode(',', $configured))));
        $candidates = [];
        foreach ($urls as $url) {
            $headers = @get_headers($url, true);
            if (!$headers) continue;
            $lastModified = $headers['Last-Modified'] ?? null;
            if (is_array($lastModified)) $lastModified = end($lastModified);
            $candidates[] = [
                'url' => $url,
                'last_modified' => $lastModified,
                'timestamp' => $lastModified ? (strtotime($lastModified) ?: 0) : 0,
            ];
        }
        if (!$candidates) throw new RuntimeException('Nessun feed GTFS raggiungibile.');
        usort($candidates, fn($a, $b) => $b['timestamp'] <=> $a['timestamp']);
        return $candidates[0];
    }

    private function download(string $url, string $target): void
    {
        $out = fopen($target, 'wb');
        if (!$out) throw new RuntimeException('Impossibile creare il file GTFS temporaneo.');
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_FILE => $out,
            CURLOPT_FOLLOWLOCATION => true,
            CURLOPT_FAILONERROR => true,
            CURLOPT_CONNECTTIMEOUT => 20,
            CURLOPT_TIMEOUT => 300,
        ]);
        $ok = curl_exec($ch);
        $error = curl_error($ch);
        curl_close($ch);
        fclose($out);
        if (!$ok) throw new RuntimeException('Download GTFS fallito: ' . $error);
    }

    private function extractArchive(string $zipFile, string $targetDir): void
    {
        if (class_exists('ZipArchive')) {
            $zip = new ZipArchive();
            if ($zip->open($zipFile) !== true) throw new RuntimeException('Archivio GTFS non valido.');
            $zip->extractTo($targetDir);
            $zip->close();
            return;
        }
        if (is_executable('/usr/bin/unzip')) {
            exec(
                '/usr/bin/unzip -oq ' . escapeshellarg($zipFile) . ' -d ' . escapeshellarg($targetDir),
                $output,
                $code
            );
            if ($code === 0) return;
        }
        throw new RuntimeException('Né ZipArchive né il comando unzip sono disponibili.');
    }

    private function connectPdo(): PDO
    {
        return new PDO(
            'mysql:host=' . ENV['DB_HOST'] . ';port=' . (ENV['DB_PORT'] ?? 3306) . ';dbname=' . ENV['DB_NAME'] . ';charset=utf8mb4',
            ENV['DB_USER'],
            ENV['DB_PASS'],
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_EMULATE_PREPARES => false]
        );
    }

    private function createStagingTables(PDO $pdo): array
    {
        $suffix = 'gtfs_' . getmypid() . '_' . time();
        $tables = [];
        foreach (array_keys(self::TABLE_FILES) as $table) {
            $name = $table . '_' . $suffix;
            $pdo->exec("CREATE TABLE `$name` LIKE `$table`");
            $tables[$table] = $name;
        }
        $tables['shapes_refined'] = 'shapes_refined_' . $suffix;
        $pdo->exec("CREATE TABLE `{$tables['shapes_refined']}` LIKE `shapes_refined`");
        $this->normalizeGtfsIdColumns($pdo, $tables);
        return $tables;
    }

    private function normalizeGtfsIdColumns(PDO $pdo, array $tables): void
    {
        foreach (self::GTFS_ID_COLUMNS as $table => $columns) {
            foreach ($columns as $column) {
                $pdo->exec(
                    "ALTER TABLE `{$tables[$table]}` " .
                    "MODIFY COLUMN `$column` VARCHAR(255) NULL"
                );
            }
        }
    }

    private function dropStagingTables(PDO $pdo, array $tables): void
    {
        foreach ($tables as $table) {
            try {
                $pdo->exec("DROP TABLE IF EXISTS `$table`");
            } catch (Throwable $ignored) {
            }
        }
    }

    private function importCsv(PDO $pdo, string $table, string $file, ?callable $progress = null): int
    {
        if (!is_file($file)) throw new RuntimeException(basename($file) . ' mancante.');
        $handle = fopen($file, 'rb');
        $headers = fgetcsv($handle, 0, ',', '"', '\\');
        if (!$headers) throw new RuntimeException('Header CSV non valido: ' . basename($file));

        $columns = $pdo->query("SHOW COLUMNS FROM `$table`")->fetchAll(PDO::FETCH_COLUMN);
        $insertColumns = array_values(array_intersect($headers, $columns));
        if (!$insertColumns) throw new RuntimeException('Nessuna colonna importabile per ' . basename($file));
        $positions = array_map(fn($column) => array_search($column, $headers, true), $insertColumns);
        $quoted = implode(',', array_map(fn($column) => "`$column`", $insertColumns));
        $count = 0;
        $batch = [];
        $batchSize = 500;
        $pdo->beginTransaction();
        while (($row = fgetcsv($handle, 0, ',', '"', '\\')) !== false) {
            if (count($row) < count($headers)) $row = array_pad($row, count($headers), null);
            $batch[] = array_map(function ($position) use ($row) {
                $value = $row[$position] ?? null;
                return $value === '' ? null : $value;
            }, $positions);
            $count++;
            if (count($batch) >= $batchSize) {
                $this->insertCsvBatch($pdo, $table, $quoted, $batch);
                $batch = [];
                if ($count % 5000 === 0) {
                    $pdo->commit();
                    $pdo->beginTransaction();
                    if ($progress) $progress($count);
                }
            }
        }
        if ($batch) $this->insertCsvBatch($pdo, $table, $quoted, $batch);
        $pdo->commit();
        fclose($handle);
        return $count;
    }

    private function insertCsvBatch(PDO $pdo, string $table, string $quotedColumns, array $rows): void
    {
        $rowPlaceholders = '(' . implode(',', array_fill(0, count($rows[0]), '?')) . ')';
        $placeholders = implode(',', array_fill(0, count($rows), $rowPlaceholders));
        $values = [];
        foreach ($rows as $row) {
            array_push($values, ...$row);
        }
        $pdo->prepare(
            "INSERT INTO `$table` ($quotedColumns) VALUES $placeholders"
        )->execute($values);
    }

    private function countCsvRows(string $file): int
    {
        if (!is_file($file)) throw new RuntimeException(basename($file) . ' mancante.');
        $handle = fopen($file, 'rb');
        $lines = 0;
        while (fgets($handle) !== false) $lines++;
        fclose($handle);
        return max(0, $lines - 1);
    }

    private function populateDataUrls(PDO $pdo, string $stopsTable): int
    {
        $json = @file_get_contents('https://oraritemporeale.actv.it/aut/backend/page/stops');
        $items = $json ? json_decode($json, true) : null;
        if (!is_array($items)) {
            // Il feed fermate e' dietro WAF (Incapsula): il download fallisce
            // sempre, quindi si riusa la mappatura stop_id -> data_url gia'
            // presente nella tabella live invece di abortire l'intero import.
            $copied = (int) $pdo->exec(
                "UPDATE `$stopsTable` s JOIN `stops` old ON old.stop_id = s.stop_id
                 SET s.data_url = old.data_url
                 WHERE old.data_url IS NOT NULL AND old.data_url <> ''"
            );
            if ($copied === 0) {
                throw new RuntimeException('Feed fermate ACTV non disponibile e nessun data_url esistente da riusare.');
            }
            return $copied;
        }
        $stmt = $pdo->prepare("UPDATE `$stopsTable` SET data_url = ? WHERE stop_id = ?");
        $updated = 0;
        foreach ($items as $item) {
            if (!preg_match_all('/\[(\d+)\]/', $item['description'] ?? '', $matches)) continue;
            foreach ($matches[1] as $stopId) {
                $stmt->execute([$item['name'] ?? null, $stopId]);
                $updated += $stmt->rowCount();
            }
        }
        return $updated;
    }

    private function populateRefinedShapes(PDO $pdo, string $shapesTable, string $refinedTable): void
    {
        $pdo->exec("INSERT INTO `$refinedTable` (shape_id, lat, lng, sequence, dist_traveled)
                    SELECT shape_id, shape_pt_lat, shape_pt_lon, shape_pt_sequence, shape_dist_traveled
                    FROM `$shapesTable`
                    ORDER BY shape_id, shape_pt_sequence");
    }

    private function publishTables(PDO $pdo, array $staging): array
    {
        $timestamp = date('YmdHis');
        $renames = [];
        $backups = [];
        foreach (array_merge(array_keys(self::TABLE_FILES), ['shapes_refined']) as $table) {
            $backup = $table . '_backup_' . $timestamp;
            $renames[] = "`$table` TO `$backup`";
            $renames[] = "`{$staging[$table]}` TO `$table`";
            $backups[] = $backup;
        }
        $pdo->exec('RENAME TABLE ' . implode(', ', $renames));
        return array_combine(
            array_merge(array_keys(self::TABLE_FILES), ['shapes_refined']),
            $backups
        );
    }

    private function dropTableBackups(PDO $pdo, array $backups): void
    {
        foreach ($backups as $backup) $pdo->exec("DROP TABLE `$backup`");
    }

    private function rollbackTables(PDO $pdo, array $backups): void
    {
        $renames = [];
        $failedTables = [];
        foreach ($backups as $table => $backup) {
            $failed = $table . '_failed_' . date('YmdHis');
            $renames[] = "`$table` TO `$failed`";
            $renames[] = "`$backup` TO `$table`";
            $failedTables[] = $failed;
        }
        $pdo->exec('RENAME TABLE ' . implode(', ', $renames));
        foreach ($failedTables as $failed) $pdo->exec("DROP TABLE `$failed`");
    }

    // ACTV sometimes publishes tomorrow's timetable before today's service ends.
    public static function checkCalendar(string $directory, ?string $today = null): void
    {
        $today ??= (new DateTimeImmutable('today', new DateTimeZone('Europe/Rome')))->format('Ymd');
        $file = @fopen($directory . '/calendar.txt', 'rb');
        if (!$file) throw new RuntimeException('Calendario GTFS mancante.');
        try {
            $columns = array_flip(fgetcsv($file, 0, ',', '"', '') ?: []);
            while (($row = fgetcsv($file, 0, ',', '"', '')) !== false) {
                $start = $row[$columns['start_date'] ?? -1] ?? '';
                $end = $row[$columns['end_date'] ?? -1] ?? '';
                if ($start && $start <= $today && $today <= $end) return;
            }
        } finally {
            fclose($file);
        }
        throw new RuntimeException("Il calendario GTFS non copre $today. Mantengo il feed precedente.");
    }

    private function publishNavigation(string $data, string $cache): void
    {
        $root = BASE_PATH . '/data/gtfs';
        $published = [];
        try {
            foreach ([$data => "$root/navigation", $cache => "$root/cache/navigation"] as $source => $target) {
                $backup = $source . '.previous';
                if (is_dir($target) && !rename($target, $backup)) {
                    throw new RuntimeException('Impossibile archiviare la navigazione.');
                }
                $published[$source] = $target;
                if (!rename($source, $target)) throw new RuntimeException('Pubblicazione navigazione fallita.');
            }
        } catch (Throwable $error) {
            foreach (array_reverse($published, true) as $source => $target) {
                if (is_dir($target)) rename($target, $source);
                if (is_dir($source . '.previous')) rename($source . '.previous', $target);
            }
            throw $error;
        }
    }

    private function publishCache(string $newCache): void
    {
        $target = BASE_PATH . '/data/gtfs/cache';
        $parent = dirname($target);
        if (!is_dir($parent)) mkdir($parent, 0775, true);
        $backup = $target . '.backup-' . date('YmdHis');
        // Keep the live cache readable while copying independent data.
        // Old planner files and removed routes belong to the previous feed.
        foreach (['navigation', 'shapes'] as $directory) {
            $source = $target . '/' . $directory;
            if (is_dir($source)) $this->copyMissing($source, $newCache . '/' . $directory);
        }
        if (is_dir($target) && !rename($target, $backup)) {
            throw new RuntimeException('Impossibile archiviare la cache GTFS corrente.');
        }
        if (!rename($newCache, $target)) {
            if (is_dir($backup)) rename($backup, $target);
            throw new RuntimeException('Impossibile pubblicare la nuova cache GTFS.');
        }
        $this->removeTree($backup);
    }

    private function copyMissing(string $from, string $to): void
    {
        if (!is_dir($to) && !mkdir($to, 0775, true) && !is_dir($to)) {
            throw new RuntimeException('Impossibile preparare la cache GTFS.');
        }
        $iterator = new RecursiveIteratorIterator(
            new RecursiveDirectoryIterator($from, FilesystemIterator::SKIP_DOTS),
            RecursiveIteratorIterator::SELF_FIRST
        );
        foreach ($iterator as $item) {
            $rel = substr($item->getPathname(), strlen($from));
            $dest = $to . $rel;
            if ($item->isDir()) {
                if (!is_dir($dest)) mkdir($dest, 0775, true);
            } elseif (!file_exists($dest)) {
                if (!copy($item->getPathname(), $dest)) {
                    throw new RuntimeException('Impossibile conservare ' . $item->getFilename());
                }
            }
        }
    }

    private function publishRawFeed(string $extractDir): void
    {
        $target = BASE_PATH . '/data/gtfs';
        if (!is_dir($target)) mkdir($target, 0775, true);
        foreach (glob($extractDir . '/*.txt') ?: [] as $file) {
            $destination = $target . '/' . basename($file);
            if (!copy($file, $destination)) {
                throw new RuntimeException('Impossibile pubblicare ' . basename($file));
            }
        }
    }

    private function setTask(array &$state, string $id, string $status, ?int $current = null): void
    {
        foreach ($state['tasks'] as &$task) {
            if ($task['id'] !== $id) continue;
            $task['status'] = $status;
            if ($current !== null) $task['current'] = $current;
            if ($status !== 'running') $task['detail'] = null;
            $state['current_task'] = [
                'id' => $id,
                'name' => $task['name'],
                'detail' => $task['detail'] ?? null,
            ];
        }
        unset($task);
        $this->writeState($state);
    }

    private function advanceTask(array &$state, string $id): void
    {
        foreach ($state['tasks'] as &$task) {
            if ($task['id'] === $id) $task['current']++;
        }
        unset($task);
        $this->writeState($state);
    }

    private function setTaskDetail(array &$state, string $id, string $detail): void
    {
        foreach ($state['tasks'] as &$task) {
            if ($task['id'] !== $id) continue;
            $task['detail'] = $detail;
            $state['current_task'] = [
                'id' => $id,
                'name' => $task['name'],
                'detail' => $detail,
            ];
        }
        unset($task);
        $this->appendDiagnostic("task=$id detail=$detail");
        $this->writeState($state);
    }

    private function setTaskProgress(
        array &$state,
        string $id,
        string $status,
        int $current,
        int $total
    ): void {
        foreach ($state['tasks'] as &$task) {
            if ($task['id'] !== $id) continue;
            $task['status'] = $status;
            $task['current'] = min($current, $total);
            $task['total'] = max(1, $total);
        }
        unset($task);
        $this->writeState($state);
    }

    private function writeState(array &$state): void
    {
        $state['updated_at'] = date(DATE_ATOM);
        $this->writeJson($this->stateFile, $state);
    }

    private function readJson(string $file): array
    {
        if (!is_file($file)) return [];
        $data = json_decode((string) file_get_contents($file), true);
        return is_array($data) ? $data : [];
    }

    private function writeJson(string $file, array $data): void
    {
        $temp = $file . '.tmp-' . getmypid();
        try {
            $json = json_encode(
                $data,
                JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR
            );
        } catch (JsonException $error) {
            throw new RuntimeException('Scrittura stato GTFS fallita: ' . $error->getMessage(), 0, $error);
        }
        if (file_put_contents($temp, $json, LOCK_EX) === false || !rename($temp, $file)) {
            @unlink($temp);
            throw new RuntimeException('Impossibile scrivere lo stato GTFS: ' . $file);
        }
    }

    private function failureDetails(array $state, Throwable|array $error): array
    {
        $isThrowable = $error instanceof Throwable;
        $current = $state['current_task'] ?? null;
        return [
            'type' => $isThrowable ? get_class($error) : 'PHP_FATAL',
            'message' => $isThrowable ? $error->getMessage() : (string) ($error['message'] ?? 'Errore PHP sconosciuto'),
            'file' => $isThrowable ? $error->getFile() : ($error['file'] ?? null),
            'line' => $isThrowable ? $error->getLine() : ($error['line'] ?? null),
            'task' => $current,
            'memory' => [
                'current_bytes' => memory_get_usage(true),
                'peak_bytes' => memory_get_peak_usage(true),
                'limit' => ini_get('memory_limit'),
            ],
            'workspace' => $state['workspace'] ?? null,
            'trace' => $isThrowable ? array_slice($error->getTrace(), 0, 8) : null,
        ];
    }

    private function appendDiagnostic(string $message): void
    {
        @file_put_contents(
            $this->logFile,
            '[' . date(DATE_ATOM) . '] ' . $message . PHP_EOL,
            FILE_APPEND | LOCK_EX
        );
    }

    private function removeTree(string $path): void
    {
        if (!file_exists($path)) return;
        if (is_file($path) || is_link($path)) {
            unlink($path);
            return;
        }
        $items = array_diff(scandir($path), ['.', '..']);
        foreach ($items as $item) $this->removeTree($path . '/' . $item);
        rmdir($path);
    }

    private function tailLog(int $lines): array
    {
        if (!is_file($this->logFile)) return [];
        $all = file($this->logFile, FILE_IGNORE_NEW_LINES);
        return array_slice($all ?: [], -$lines);
    }
}
