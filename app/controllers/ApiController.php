<?php
class ApiController {

    private function getDb($joins = "") {
        if (!class_exists('databaseConnector')) {
            require_once BASE_PATH . '/app/models/databaseConnector.php';
        }
        $db = databaseConnector::getInstance();
        $db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME'], $joins);
        return $db;
    }

    private function requireAdminJson(): bool {
        if (AdminAuth::check()) return true;
        http_response_code(401);
        header('Content-Type: application/json');
        echo json_encode(['success' => false, 'error' => 'Autenticazione amministratore richiesta']);
        return false;
    }

    private function adminJsonInput(): ?array {
        $data = json_decode((string) file_get_contents('php://input'), true);
        if (!is_array($data)) $data = $_POST;
        if (!AdminAuth::verifyCsrf($data['csrf'] ?? null)) {
            http_response_code(403);
            header('Content-Type: application/json');
            echo json_encode(['success' => false, 'error' => 'Token CSRF non valido']);
            return null;
        }
        return $data;
    }

    function adminGtfsUpdateStatus() {
        if (!$this->requireAdminJson()) return;
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        try {
            require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';
            echo json_encode(['success' => true, 'data' => (new GtfsUpdateManager())->getOverview()]);
        } catch (Throwable $e) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    function adminDatabaseHealth() {
        if (!$this->requireAdminJson()) return;
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, max-age=0');
        try {
            require_once BASE_PATH . '/app/services/DatabaseHealthService.php';
            echo json_encode([
                'success' => true,
                'data' => (new DatabaseHealthService())->inspect(),
            ], JSON_INVALID_UTF8_SUBSTITUTE);
        } catch (Throwable $e) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'Impossibile completare la verifica del database.'], JSON_INVALID_UTF8_SUBSTITUTE);
        }
    }

    function adminGtfsUpdateConfig() {
        if (!$this->requireAdminJson()) return;
        $data = $this->adminJsonInput();
        if ($data === null) return;
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        try {
            require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';
            $config = (new GtfsUpdateManager())->saveConfig($data);
            echo json_encode(['success' => true, 'config' => $config]);
        } catch (Throwable $e) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    function adminGtfsUpdateStart() {
        if (!$this->requireAdminJson()) return;
        $data = $this->adminJsonInput();
        if ($data === null) return;
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        try {
            require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';
            $result = (new GtfsUpdateManager())->start('manual');
            if (!$result['started']) http_response_code(409);
            echo json_encode(array_merge(['success' => $result['started']], $result));
        } catch (Throwable $e) {
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => $e->getMessage()]);
        }
    }

    function adminGtfsRealtimeInspect() {
        if (!$this->requireAdminJson()) return;
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store, max-age=0');

        $service = (string)($_GET['service'] ?? 'automobilistico');
        $kind = (string)($_GET['kind'] ?? 'vehicles');
        if (!in_array($service, ['automobilistico', 'navigation'], true)
            || !in_array($kind, ['vehicles', 'updates'], true)) {
            http_response_code(422);
            echo json_encode(['success' => false, 'error' => 'Servizio o feed GTFS-RT non valido']);
            return;
        }

        try {
            require_once BASE_PATH . '/app/services/GtfsRealtime.php';
            echo json_encode([
                'success' => true,
                'data' => GtfsRealtime::inspect($kind, $service),
            ], JSON_INVALID_UTF8_SUBSTITUTE);
        } catch (Throwable $e) {
            http_response_code(502);
            echo json_encode([
                'success' => false,
                'error' => $e->getMessage(),
                'service' => $service,
                'kind' => $kind,
            ], JSON_INVALID_UTF8_SUBSTITUTE);
        }
    }

    private function ensureFeedbackTable(): void {
        $this->getDb()->query("CREATE TABLE IF NOT EXISTS feedback (
            id INT AUTO_INCREMENT PRIMARY KEY,
            category VARCHAR(32) NOT NULL,
            priority VARCHAR(16) NOT NULL DEFAULT 'normal',
            status VARCHAR(16) NOT NULL DEFAULT 'new',
            name VARCHAR(120) NULL,
            email VARCHAR(190) NULL,
            subject VARCHAR(180) NULL,
            message TEXT NOT NULL,
            ip_hash CHAR(64) NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            INDEX idx_feedback_status (status), INDEX idx_feedback_category (category), INDEX idx_feedback_created (created_at)
        )");
    }

    function feedback() {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo json_encode(['success'=>false,'error'=>'Metodo non consentito']); return; }
        $data = json_decode((string) file_get_contents('php://input'), true);
        if (!is_array($data)) $data = $_POST;
        if (!empty($data['website'])) { echo json_encode(['success'=>true]); return; }
        $categories = ['feature', 'bug', 'improvement', 'question', 'other'];
        $priorities = ['low', 'normal', 'high'];
        $category = trim((string)($data['category'] ?? ''));
        $priority = trim((string)($data['priority'] ?? 'normal'));
        $message = trim((string)($data['message'] ?? ''));
        if (!in_array($category, $categories, true)) { http_response_code(422); echo json_encode(['success'=>false,'error'=>'Seleziona una categoria valida.']); return; }
        if (!in_array($priority, $priorities, true)) $priority = 'normal';
        if (mb_strlen($message) < 10 || mb_strlen($message) > 5000) { http_response_code(422); echo json_encode(['success'=>false,'error'=>'Il messaggio deve contenere tra 10 e 5000 caratteri.']); return; }
        $email = trim((string)($data['email'] ?? ''));
        if ($email !== '' && !filter_var($email, FILTER_VALIDATE_EMAIL)) { http_response_code(422); echo json_encode(['success'=>false,'error'=>'Inserisci un indirizzo email valido oppure lascia il campo vuoto.']); return; }
        try {
            $db = $this->getDb();
            $this->ensureFeedbackTable();
            $db->query('INSERT INTO feedback (category, priority, name, email, subject, message, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?)', [
                $category, $priority, trim((string)($data['name'] ?? '')) ?: null, $email ?: null,
                trim((string)($data['subject'] ?? '')) ?: null, $message,
                hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'))
            ]);
            echo json_encode(['success'=>true,'message'=>'Grazie, il tuo feedback è stato inviato.']);
        } catch (Throwable $e) {
            http_response_code(500); echo json_encode(['success'=>false,'error'=>'Impossibile salvare il feedback in questo momento.']);
            Logger::log('EXCEPTION', 'Feedback insert: ' . $e->getMessage(), __FILE__, __LINE__);
        }
    }

    private function ensureBetaTestersTable(): void {
        $this->getDb()->query("CREATE TABLE IF NOT EXISTS beta_testers (
            id INT AUTO_INCREMENT PRIMARY KEY,
            email VARCHAR(190) NOT NULL,
            name VARCHAR(120) NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            ip_hash CHAR(64) NULL,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_beta_email (email),
            INDEX idx_beta_status (status),
            INDEX idx_beta_created (created_at)
        )");
    }

    function betaTester() {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') { http_response_code(405); echo json_encode(['success'=>false,'error'=>'Metodo non consentito']); return; }
        $data = json_decode((string) file_get_contents('php://input'), true);
        if (!is_array($data)) $data = $_POST;
        if (!empty($data['website'])) { echo json_encode(['success'=>true]); return; }
        $email = mb_strtolower(trim((string)($data['email'] ?? '')));
        if ($email === '' || mb_strlen($email) > 190 || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
            http_response_code(422); echo json_encode(['success'=>false,'error'=>'Inserisci un indirizzo email valido (quello del tuo account Google).']); return;
        }
        $name = mb_substr(trim((string)($data['name'] ?? '')), 0, 120);
        try {
            $db = $this->getDb();
            $this->ensureBetaTestersTable();
            $existing = $db->query('SELECT id FROM beta_testers WHERE email = ?', [$email]);
            if (!empty($existing)) {
                echo json_encode(['success'=>true,'message'=>'Questa email è già registrata: ti avviseremo appena il test si apre.','already'=>true]);
                return;
            }
            $db->query('INSERT INTO beta_testers (email, name, ip_hash) VALUES (?, ?, ?)', [
                $email, $name !== '' ? $name : null,
                hash('sha256', (string)($_SERVER['REMOTE_ADDR'] ?? 'unknown'))
            ]);
            echo json_encode(['success'=>true,'message'=>'Iscrizione registrata! Ti avviseremo appena il test Android si apre.']);
        } catch (Throwable $e) {
            http_response_code(500); echo json_encode(['success'=>false,'error'=>'Impossibile registrare l\'iscrizione in questo momento.']);
            Logger::log('EXCEPTION', 'Beta tester insert: ' . $e->getMessage(), __FILE__, __LINE__);
        }
    }

    // Refactored from dbControll::api_gtfsIdentify
    function api_gtfsIdentify() {
        if (!isset($_GET['return'])) {
            require BASE_PATH . '/app/views/gtfsIdentify.php';
            return;
        }
        header('Content-Type: application/json');
        header('Cache-Control: public, max-age=300, stale-while-revalidate=900');
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        $keys = ['time', 'busTrack', 'busDirection', 'day', 'stop', 'lineId', 'stopId', 'excludeTripIds', 'limit'];
        $arguments = [];
        foreach ($keys as $key) $arguments[$key] = (string)($_GET[$key] ?? '');
        $payload = ResponseCache::remember('gtfs-identify|' . hash('sha256', json_encode($arguments)), 300, function () {
            ob_start();
            require BASE_PATH . '/app/views/gtfsIdentify.php';
            $json = (string)ob_get_clean();
            $decoded = json_decode($json, true);
            return is_array($decoded) ? $decoded : ['error' => 'Risposta GTFS non valida'];
        });
        echo json_encode($payload, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    // Refactored from dbControll::gtfsTripBuilder
    function gtfsTripBuilder() {
        $tripId = $_GET['trip_id'] ?? '';

        header("Content-Type: application/json");
        header('Cache-Control: public, max-age=3600, stale-while-revalidate=86400');
        if ($tripId === '') {
            header('HTTP/1.1 400 Bad Request');
            echo json_encode(['error' => 'Missing trip_id parameter']);
            return;
        }

        if (str_starts_with($tripId, 'NAV_')) {
            require_once BASE_PATH . '/app/services/LineScheduleProvider.php';
            echo json_encode((new LineScheduleProvider())->tripStops($tripId));
            return;
        }

        $db = $this->getDb();

        $stops = $db->query(
            "SELECT
                stops.stop_id,
                stops.stop_code,
                stops.stop_name,
                stops.stop_lat,
                stops.stop_lon,
                stops.data_url,
                stop_times.trip_id,
                stop_times.arrival_time,
                stop_times.departure_time,
                stop_times.stop_sequence,
                stop_times.stop_headsign,
                stop_times.pickup_type,
                stop_times.drop_off_type,
                stop_times.shape_dist_traveled
            FROM stops
            INNER JOIN stop_times ON stops.stop_id = stop_times.stop_id
            WHERE stop_times.trip_id = ?
            ORDER BY stop_times.stop_sequence
            ",
            [$tripId]
        );

        // Alcuni trip contengono la stessa fermata due volte consecutive.
        $uniqueStops = [];
        $previousStopId = null;
        foreach ($stops as $stop) {
            if ((string) $stop['stop_id'] === $previousStopId) continue;
            $uniqueStops[] = $stop;
            $previousStopId = (string) $stop['stop_id'];
        }

        echo json_encode($uniqueStops);
    }

    // Refactored from dbControll::gtfsStopTranslater
    function gtfsStopTranslater() {
        $tripId = $_GET['trip_id'] ?? '';

        header("Content-Type: application/json");
        if ($tripId === '') {
            header('HTTP/1.1 400 Bad Request');
            echo json_encode(['error' => 'Missing trip_id parameter']);
            return;
        }

        $db = $this->getDb();

        // Fixed typo in original query: 'stops.,' -> 'stops.*,'
        $stops = $db->query("SELECT stops.*, stop_times.* FROM stops INNER JOIN stop_times ON stops.stop_id = stop_times.stop_id WHERE trip_id = ? ORDER BY stop_times.arrival_time", [$tripId]);
        echo json_encode($stops);
    }

    // Moved from Controller::stopsJson and renamed
    function stops() {
        header("Content-Type: application/json");
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        // Se il DB e' irraggiungibile di recente, non riproviamo la
        // connessione (timeout di ~5s) a ogni richiesta: andiamo diretti
        // alla cache GTFS per qualche minuto.
        $dbDownFlag = BASE_PATH . '/data/runtime-cache/db-down.flag';
        $dbRecentlyDown = is_file($dbDownFlag) && filemtime($dbDownFlag) + 600 > time();
        try {
            if ($dbRecentlyDown) throw new RuntimeException('DB flag down');
            // L'elenco completo e' lento da preparare (join DB + merge con le
            // fermate di navigazione) e cambia solo all'aggiornamento GTFS:
            // lo cachiamo assieme alle fermate merging, il filtro ?stop=
            // resta applicato a ogni richiesta.
            $stops = ResponseCache::remember('stops:all', 6 * 3600, function () {
                $db = $this->getDb();
                return $this->mergeNavigationStops($db->query("SELECT * FROM stops"));
            });
            @unlink($dbDownFlag);
            $stops = $this->filterStopsByParam($stops);
            echo json_encode($stops, JSON_INVALID_UTF8_SUBSTITUTE);
        } catch (Throwable $e) {
            // Segna il DB come irraggiungibile solo al primo fallimento:
            // le richieste fatte "in flag" non lo rinnovano, cosi' la
            // finestra di 10 minuti decade da sola e il DB viene
            // riprovato periodicamente.
            if (!$dbRecentlyDown) @file_put_contents($dbDownFlag, '1');
            // La cache GTFS è sufficiente per la ricerca fermate e mantiene
            // l'endpoint JSON funzionante anche durante un'interruzione DB.
            // Cache breve: durante un outage DB non ripagheremmo il timeout
            // di connessione a ogni richiesta.
            $cacheFile = BASE_PATH . '/data/gtfs/cache/stops.json';
            $stops = ResponseCache::remember('stops:all:fallback', 600, function () use ($cacheFile) {
                $cached = is_file($cacheFile)
                    ? json_decode((string) file_get_contents($cacheFile), true)
                    : null;
                if (!is_array($cached)) return null;
                $stops = [];
                foreach ($cached as $stop) {
                    if (!is_array($stop) || !isset($stop['id'], $stop['name'], $stop['lat'], $stop['lon'])) continue;
                    $stops[] = [
                        'stop_id' => (string) $stop['id'],
                        'stop_name' => (string) $stop['name'],
                        'stop_lat' => (float) $stop['lat'],
                        'stop_lon' => (float) $stop['lon']
                    ];
                }
                return $this->mergeNavigationStops($stops);
            });
            if (is_array($stops)) {
                $stops = $this->filterStopsByParam($stops);
                echo json_encode($stops, JSON_INVALID_UTF8_SUBSTITUTE);
                return;
            }

            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'Errore nel caricamento delle fermate'], JSON_INVALID_UTF8_SUBSTITUTE);
            Logger::log('PHP_ERROR', 'stops: ' . $e->getMessage());
        }
    }

    private function mergeNavigationStops(array $stops): array {
        $file = BASE_PATH . '/data/gtfs/cache/navigation/stops.json';
        $navigation = is_file($file) ? json_decode((string)file_get_contents($file), true) : [];
        foreach (is_array($navigation) ? $navigation : [] as $stop) {
            if (!is_array($stop)) continue;
            $stops[] = ['stop_id' => (string)($stop['id'] ?? ''), 'stop_name' => (string)($stop['name'] ?? ''), 'stop_lat' => (float)($stop['lat'] ?? 0), 'stop_lon' => (float)($stop['lon'] ?? 0), 'service' => 'navigation', 'mode' => 'water'];
        }
        foreach ($stops as &$stop) {
            if (!isset($stop['service'])) { $stop['service'] = 'automobilistico'; $stop['mode'] = 'bus'; }
        }
        return $stops;
    }

    /**
     * ?stop=4586-4587 restringe l'elenco alle fermate i cui token data_url
     * (o lo stop_id esatto) compaiono nel parametro. Stesso criterio di
     * gtfs-passages: serve alla pagina fermata per le coordinate delle
     * sotto-fermate senza scaricare tutto il dataset.
     */
    private function filterStopsByParam(array $stops): array {
        if (($_GET['lines'] ?? '') === '1') {
            $catalog = ResponseCache::remember('stop-line-tags-v1', 3600, static function () {
                $catalog = [];
                foreach (['automobilistico'=>'', 'navigation'=>'/navigation'] as $service => $folder) {
                    $base = BASE_PATH . '/data/gtfs/cache' . $folder;
                    if (!is_file($base.'/stop_routes_index.json') || !is_file($base.'/routes.json')) continue;
                    $index = json_decode(file_get_contents($base.'/stop_routes_index.json'), true) ?: [];
                    $routes = json_decode(file_get_contents($base.'/routes.json'), true) ?: [];
                    foreach ($index as $id => $routeIds) {
                        foreach ($routeIds as $route) {
                            $name = $routes[$route]['short_name'] ?? '';
                            if ($name === '') continue;
                            $catalog[$service][$id][$name] = explode('_', $route)[1] ?? '';
                        }
                    }
                }
                return $catalog;
            });
            foreach ($stops as &$stop) {
                $tags = $catalog[$stop['service'] ?? 'automobilistico'][$stop['stop_id']] ?? [];
                $stop['lines'] = array_map('strval', array_keys($tags));
                $stop['lineTags'] = (object)$tags;
            }
            unset($stop);
        }
        $param = trim((string)($_GET['stop'] ?? ''));
        if ($param === '') return $stops;
        $tokens = array_values(array_filter(explode('-', $param), fn($t) => $t !== ''));
        $wanted = [];
        foreach ($stops as $stop) {
            $id = (string)($stop['stop_id'] ?? $stop['id'] ?? '');
            $dataUrlTokens = array_filter(explode('-', (string)($stop['data_url'] ?? '')), fn($t) => $t !== '');
            if ($id === $param || in_array($id, $tokens, true) || array_intersect($tokens, $dataUrlTokens)) {
                $wanted[] = $stop;
            }
        }
        return array_values($wanted);
    }

    /**
     * Parse a "lat,lon" string into validated [lat, lon] floats, or null if invalid.
     */
    private function parseLatLon(string $value): ?array {
        $parts = explode(',', $value);
        if (count($parts) !== 2) {
            return null;
        }
        $lat = trim($parts[0]);
        $lon = trim($parts[1]);
        if (!is_numeric($lat) || !is_numeric($lon)) {
            return null;
        }
        $lat = (float) $lat;
        $lon = (float) $lon;
        if ($lat < -90 || $lat > 90 || $lon < -180 || $lon > 180) {
            return null;
        }
        return [$lat, $lon];
    }

    function planRoute() {
        // Evita che notice/warning emessi da librerie o dati GTFS contaminino
        // la risposta dell'API e provochino un JSON.parse nel browser.
        ini_set('memory_limit', '512M');
        set_time_limit(120);
        $outputLevel = ob_get_level();
        ob_start();
        require_once BASE_PATH . '/app/services/RoutePlanner.php';
        require_once BASE_PATH . '/app/services/ConnectionScanPlanner.php';

        $origin = $_GET['from'] ?? '';
        $dest = $_GET['to'] ?? '';
        $time = $_GET['time'] ?? date('H:i:s');
        $dateInput = (string)($_GET['date'] ?? date('Y-m-d'));
        $dateObject = DateTimeImmutable::createFromFormat('!Y-m-d', $dateInput);
        $date = $dateObject && $dateObject->format('Y-m-d') === $dateInput ? $dateInput : null;
        $originService = in_array($_GET['from_service'] ?? null, ['automobilistico', 'navigation'], true)
            ? (string)$_GET['from_service'] : null;
        $destService = in_array($_GET['to_service'] ?? null, ['automobilistico', 'navigation'], true)
            ? (string)$_GET['to_service'] : null;
        $optimize = $_GET['optimize'] ?? 'time';
        // Il planner multimodale e sempre attivo: bus, navigazione e cambi.
        $mode = 'all';
        if (!in_array($optimize, ['time', 'transfers', 'walking'], true)) {
            $optimize = 'time';
        }

        // Ensure time is in HH:MM:SS format
        if (strlen($time) == 5) {
            $time .= ':00';
        }

        try {
            if ($origin === '' || $dest === '') throw new InvalidArgumentException('Origine e destinazione sono obbligatorie');
            if ($date === null) throw new InvalidArgumentException('La data deve essere nel formato YYYY-MM-DD');
            $planner = new RoutePlanner();

            // Ogni endpoint e' una lista di fermate candidate. Per un indirizzo
            // sono le fermate raggiungibili a piedi (la piu' vicina non e' sempre
            // la migliore: una fermata un po' piu' lontana puo' avere una linea
            // diretta ed evitare un cambio); per una fermata e' la sola scelta.
            $originIsAddress = false;
            $destIsAddress = false;
            $originCoords = null;
            $destCoords = null;
            $originCandidates = null;
            $destCandidates = null;
            $originName = trim((string)($_GET['from_name'] ?? ''));
            $destName = trim((string)($_GET['to_name'] ?? ''));

            if (strpos($origin, ',') !== false && ($coords = $this->parseLatLon($origin)) !== null) {
                $originIsAddress = true;
                $originCoords = $coords;
                $originCandidates = $planner->findNearestStops($coords[0], $coords[1]);
            }
            if (strpos($dest, ',') !== false && ($coords = $this->parseLatLon($dest)) !== null) {
                $destIsAddress = true;
                $destCoords = $coords;
                $destCandidates = $planner->findNearestStops($coords[0], $coords[1]);
            }

            if (!$originIsAddress) {
                $originCandidates = [[
                    'id' => $origin, 'service' => $originService, 'walk_seconds' => 0,
                    'walking_time' => 0, 'distance' => 0, 'name' => '',
                ]];
            }
            if (!$destIsAddress) {
                $destCandidates = [[
                    'id' => $dest, 'service' => $destService, 'walk_seconds' => 0,
                    'walking_time' => 0, 'distance' => 0, 'name' => '',
                ]];
            }

            // Diagnostica: /api/plan-route?debug=1 (eventualmente con from/to/time)
            if (isset($_GET['debug'])) {
                header('Content-Type: application/json');
                $summarize = fn($list) => array_map(fn($c) => [
                    'id' => $c['id'] ?? null, 'name' => $c['name'] ?? null,
                    'service' => $c['service'] ?? null, 'distance' => $c['distance'] ?? null,
                    'walking_time' => $c['walking_time'] ?? null,
                ], $list ?? []);
                echo json_encode([
                    'received' => ['from' => $origin, 'to' => $dest, 'date' => $date, 'time' => $time],
                    'origin_is_address' => $originIsAddress,
                    'dest_is_address' => $destIsAddress,
                    'origin_candidates' => $summarize($originCandidates),
                    'dest_candidates' => $summarize($destCandidates),
                    'cache' => $planner->getCacheStats(),
                ], JSON_PRETTY_PRINT);
                return;
            }

            $connectionPlanner = new ConnectionScanPlanner();
            $routes = $connectionPlanner->planAlternativesWithEndpoints(
                $originCandidates ?? [],
                $destCandidates ?? [],
                $date,
                $time,
                $originService,
                $destService
            );

            // Tra due indirizzi l'opzione "solo a piedi" e' calcolata a parte
            // (buildWalkingRoute): scarta i percorsi del planner composti solo
            // da collegamenti pedonali, che duplicherebbero quel risultato.
            if ($originIsAddress && $destIsAddress) {
                $routes = array_values(array_filter($routes, function ($route) {
                    foreach ($route['legs'] ?? [] as $leg) {
                        if (($leg['type'] ?? '') !== 'walking') return true;
                    }
                    return false;
                }));
            }

            // Post-process routes: aggiunge le tratte a piedi iniziale/finale
            // in base al candidato di fermata effettivamente usato.
            foreach ($routes as &$route) {
                $startCandidate = $route['_origin'] ?? null;
                $endCandidate = $route['_dest'] ?? null;
                unset($route['_origin'], $route['_dest']);

                // La durata del percorso include gia' il tempo per raggiungere
                // la prima fermata (il planner non fa partire il mezzo prima);
                // va aggiunta solo la camminata finale.
                if ($originIsAddress && $startCandidate) {
                    $walkMinutes = max(1, (int)($startCandidate['walking_time'] ?? 1));
                    // La prima gamba del percorso parte dalla fermata usata
                    // davvero (puo' essere una sorella del candidato stilato
                    // per nome): e' quella la destinazione della camminata.
                    $firstLeg = $route['legs'][0] ?? null;
                    $boardName = $firstLeg['origin'] ?? ($startCandidate['name'] ?? '');
                    array_unshift($route['legs'], [
                        'type' => 'walking',
                        'distance' => (int)($startCandidate['distance'] ?? 0),
                        'duration' => $walkMinutes,
                        'departure_time' => $time,
                        'arrival_time' => date('H:i:s', strtotime($time) + ($walkMinutes * 60)),
                        'route_short_name' => 'Cammina',
                        'stops_count' => 0,
                        'origin' => $originName !== '' ? $originName : 'Indirizzo partenza',
                        'destination' => $boardName
                    ]);
                    $route['departure_time'] = $time;
                }

                if ($destIsAddress && $endCandidate) {
                    $walkMinutes = max(1, (int)($endCandidate['walking_time'] ?? 1));
                    $arrivalAtStop = $route['arrival_time'];
                    $arrivalAtDest = date('H:i:s', strtotime($arrivalAtStop) + ($walkMinutes * 60));
                    // L'ultima gamba del percorso puo' essere una camminata tra
                    // fermate: l'origine reale e' la sua destinazione, non il
                    // nome del candidato (fermate sorelle nello stesso gruppo).
                    $lastLeg = $route['legs'][count($route['legs']) - 1] ?? null;
                    $alightName = $lastLeg['destination'] ?? ($endCandidate['name'] ?? '');

                    if ($arrivalAtDest < $arrivalAtStop) $route['day_offset']++;
                    $route['arrival_time'] = $arrivalAtDest;
                    $route['duration'] += $walkMinutes;

                    $route['legs'][] = [
                        'type' => 'walking',
                        'distance' => (int)($endCandidate['distance'] ?? 0),
                        'duration' => $walkMinutes,
                        'departure_time' => $arrivalAtStop,
                        'arrival_time' => $arrivalAtDest,
                        'route_short_name' => 'Cammina',
                        'stops_count' => 0,
                        'origin' => $alightName,
                        'destination' => $destName !== '' ? $destName : 'Indirizzo destinazione'
                    ];
                }
            }
            unset($route);

            // Opzione "a piedi": solo tra due indirizzi e su distanze
            // effettivamente camminabili.
            if ($originIsAddress && $destIsAddress) {
                $walkOnly = $this->buildWalkingRoute($origin, $dest, $originName, $destName, $time);
                if ($walkOnly) $routes[] = $walkOnly;
            }

            $arrivalKey = function ($r) {
                $t = ConnectionCacheBuilder::timeToSeconds($r['arrival_time'] ?? '00:00:00') ?? 0;
                return ($r['day_offset'] ?? 0) * 86400 + $t;
            };

            // Apply user-selected optimization sort
            if ($optimize === 'time') {
                usort($routes, fn($a, $b) => $arrivalKey($a) <=> $arrivalKey($b));
            } else {
                usort($routes, function($a, $b) use ($optimize) {
                    if ($optimize === 'transfers') {
                        $ta = max(0, count(array_filter($a['legs'] ?? [], fn($leg) => ($leg['type'] ?? '') !== 'walking')) - 1);
                        $tb = max(0, count(array_filter($b['legs'] ?? [], fn($leg) => ($leg['type'] ?? '') !== 'walking')) - 1);
                        if ($ta !== $tb) return $ta - $tb;
                        return ($a['duration'] ?? 0) - ($b['duration'] ?? 0);
                    }
                    if ($optimize === 'walking') {
                        $wa = 0; $wb = 0;
                        foreach ($a['legs'] ?? [] as $l) {
                            if (($l['type'] ?? '') === 'walking') $wa += (int)($l['distance'] ?? 0);
                        }
                        foreach ($b['legs'] ?? [] as $l) {
                            if (($l['type'] ?? '') === 'walking') $wb += (int)($l['distance'] ?? 0);
                        }
                        if ($wa !== $wb) return $wa - $wb;
                        return ($a['duration'] ?? 0) - ($b['duration'] ?? 0);
                    }
                    return 0;
                });
            }

            header('Content-Type: application/json');
            ob_end_clean();
            echo json_encode([
                'success' => true,
                'routes' => $routes,
                'date' => $date,
                'optimize' => $optimize,
                'mode' => $mode,
                'planner' => 'connection-scan-v1'
            ]);

        } catch (Throwable $e) {
            while (ob_get_level() > $outputLevel) ob_end_clean();
            Logger::log('EXCEPTION', $e->getMessage(), $e->getFile(), $e->getLine(), $e->getTraceAsString());
            header('Content-Type: application/json');
            $clientError = $e instanceof InvalidArgumentException;
            http_response_code($clientError ? 400 : 500);
            echo json_encode([
                'success' => false,
                'code' => $clientError ? 'INVALID_REQUEST' : 'PLANNER_ERROR',
                'error' => $clientError ? $e->getMessage() : 'Errore durante la pianificazione del percorso',
                'retryable' => !$clientError
            ]);
        }
    }

    /**
     * Opzione "a piedi" tra due indirizzi: distanza in linea d'aria corretta
     * con un fattore di deviazione (canali, ponti) e velocita' pedonale.
     */
    private function buildWalkingRoute(string $originParam, string $destParam, string $originName, string $destName, string $time): ?array {
        $a = $this->parseLatLon($originParam);
        $b = $this->parseLatLon($destParam);
        if (!$a || !$b) return null;

        $lat1 = deg2rad($a[0]); $lat2 = deg2rad($b[0]);
        $dLat = $lat2 - $lat1; $dLon = deg2rad($b[1] - $a[1]);
        $h = sin($dLat / 2) ** 2 + cos($lat1) * cos($lat2) * sin($dLon / 2) ** 2;
        $straight = 6371000 * 2 * atan2(sqrt($h), sqrt(1 - $h));
        if ($straight > 2500) return null;

        $meters = (int) round($straight * 1.35);
        $minutes = max(1, (int) ceil($meters / 80)); // ~4.8 km/h

        $base = ConnectionCacheBuilder::timeToSeconds($time) ?? 0;
        $arrivalSeconds = $base + ($minutes * 60);
        $dayOffset = intdiv($arrivalSeconds, 86400);
        $arrivalTime = sprintf('%02d:%02d:%02d',
            intdiv($arrivalSeconds % 86400, 3600),
            intdiv(($arrivalSeconds % 3600), 60),
            $arrivalSeconds % 60);

        return [
            'type' => 'walking',
            'service' => 'walking',
            'mode' => 'walking',
            'departure_time' => $time,
            'arrival_time' => $arrivalTime,
            'duration' => $minutes,
            'day_offset' => $dayOffset,
            'stops_count' => 0,
            'route_short_name' => 'A piedi',
            'route_long_name' => 'Percorso a piedi',
            'transfer_stop' => '',
            'legs' => [[
                'type' => 'walking',
                'service' => 'walking',
                'mode' => 'walking',
                'departure_time' => $time,
                'arrival_time' => $arrivalTime,
                'duration' => $minutes,
                'distance' => $meters,
                'origin' => $originName !== '' ? $originName : 'Partenza',
                'destination' => $destName !== '' ? $destName : 'Destinazione',
                'route_short_name' => 'Cammina',
                'stops_count' => 0,
            ]],
        ];
    }

    /**
     * Geocoding proxy per la ricerca indirizzi: interroga Nominatim
     * server-side (User-Agent corretto, cache condivisa) invece di farlo
     * direttamente al browser, che violerebbe i usage policy e disperderebbe
     * le richieste su IP diversi senza cache.
     */
    function geocode() {
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: public, max-age=300');

        $query = trim((string)($_GET['q'] ?? ''));
        if (mb_strlen($query) < 3 || mb_strlen($query) > 200) {
            echo '[]';
            return;
        }

        require_once BASE_PATH . '/app/services/ResponseCache.php';
        try {
            $results = ResponseCache::remember('geocode:v2:' . sha1(mb_strtolower($query)), 7 * 86400, function () use ($query) {
                return $this->fetchNominatim($query);
            });
            echo json_encode($results, JSON_INVALID_UTF8_SUBSTITUTE);
        } catch (RuntimeException $error) {
            header('Cache-Control: no-store');
            http_response_code(503);
            echo '{"error":"geocode_unavailable"}';
        }
    }

    private function fetchNominatim(string $query): array {
        // viewbox = zona ACTV (Venezia, Mestre, isole, extraurbano fino a
        // Noale/Martellago); bounded=0 la usa solo come bias, cosi' non si
        // escludono luoghi appena fuori dal riquadro.
        $params = http_build_query([
            'format' => 'jsonv2',
            'q' => $query,
            'countrycodes' => 'it',
            'viewbox' => '11.9,45.15,12.75,45.6',
            'bounded' => 0,
            'limit' => 8,
            'addressdetails' => 1,
            'accept-language' => 'it',
        ]);
        $context = stream_context_create(['http' => [
            'method' => 'GET', 'timeout' => 6, 'ignore_errors' => true,
            'header' => "User-Agent: Bussola/1.0 (https://bussola.brusegan.it)\r\nAccept: application/json\r\n",
        ]]);
        $raw = @file_get_contents('https://nominatim.openstreetmap.org/search?' . $params, false, $context);
        $data = $raw === false ? null : json_decode($raw, true);
        if (!preg_match('~^HTTP/\S+ 200\b~', $http_response_header[0] ?? '') ||
            !is_array($data) || !array_is_list($data) || !str_starts_with(ltrim($raw), '[')) {
            throw new RuntimeException('Geocoder unavailable');
        }

        $results = [];
        foreach ($data as $item) {
            if (!is_array($item)) continue;
            $address = is_array($item['address'] ?? null) ? $item['address'] : [];
            $road = $address['road'] ?? $address['pedestrian'] ?? $address['footway']
                ?? $address['square'] ?? $address['path'] ?? null;
            $house = $address['house_number'] ?? null;
            $name = trim((string)($item['name'] ?? ''));
            if ($name === '' && $road) {
                $name = trim($road . ($house ? ' ' . $house : ''));
            } elseif ($name === '') {
                $parts = explode(',', (string)($item['display_name'] ?? ''));
                $name = trim((string)($parts[0] ?? ''));
            }
            if ($name === '') continue;
            $results[] = [
                'id' => 'addr_' . ($item['place_id'] ?? count($results)),
                'name' => $name,
                'parsedName' => $name,
                'fullName' => (string)($item['display_name'] ?? $name),
                'locality' => $address['city'] ?? $address['town'] ?? $address['village']
                    ?? $address['municipality'] ?? $address['suburb'] ?? null,
                'lat' => (float)($item['lat'] ?? 0),
                'lon' => (float)($item['lon'] ?? 0),
                'type' => 'address',
            ];
        }

        // Il viewbox di Nominatim e' solo un bias: senza "bounded" possono
        // tornare omonimi lontani (es. "Piazza Roma" a Padova). Tieni solo i
        // risultati nell'area ACTV, con un margine per i comuni di bordo;
        // se non resta nulla, restituisci la lista originale.
        $margin = 0.03;
        [$minLon, $minLat, $maxLon, $maxLat] = [11.9 - $margin, 45.15 - $margin, 12.75 + $margin, 45.6 + $margin];
        $local = array_values(array_filter($results, fn($r) =>
            $r['lat'] >= $minLat && $r['lat'] <= $maxLat && $r['lon'] >= $minLon && $r['lon'] <= $maxLon
        ));
        return $local !== [] ? $local : $results;
    }

    private function navigationPlanner(): RoutePlanner {
        require_once BASE_PATH . '/app/services/RoutePlanner.php';
        return new RoutePlanner('navigation');
    }

    function navigationStops() {
        header('Content-Type: application/json');
        $planner = $this->navigationPlanner();
        $stops = [];
        foreach ($planner->getStops() as $stop) {
            $stops[] = [
                'stop_id' => (string)($stop['id'] ?? ''),
                'stop_name' => (string)($stop['name'] ?? ''),
                'stop_lat' => (float)($stop['lat'] ?? 0),
                'stop_lon' => (float)($stop['lon'] ?? 0),
                'service' => 'navigation',
                'mode' => 'water'
            ];
        }
        echo json_encode($stops, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    function navigationLines() {
        header('Content-Type: application/json');
        $cache = BASE_PATH . '/data/gtfs/cache/navigation/routes.json';
        $routes = is_file($cache) ? json_decode((string)file_get_contents($cache), true) : [];
        echo json_encode(array_values(is_array($routes) ? $routes : []), JSON_INVALID_UTF8_SUBSTITUTE);
    }

    function lineColors() {
        header('Content-Type: application/json');
        $colors = [];
        try {
            ob_start();
            try {
                $rows = $this->getDb()->query("SELECT route_short_name, route_color, route_text_color FROM routes WHERE route_short_name IS NOT NULL AND route_short_name <> ''");
            } finally {
                ob_end_clean();
            }
            foreach ($rows as $row) {
                $colors['bus|' . $row['route_short_name']] = [
                    'route_color' => $this->normalizeRouteColor($row['route_color'] ?? null),
                    'route_text_color' => $this->normalizeRouteColor($row['route_text_color'] ?? null, '#FFFFFF')
                ];
            }
        } catch (Throwable $e) {
            $cache = BASE_PATH . '/data/gtfs/cache/routes.json';
            $routes = is_file($cache) ? json_decode((string)file_get_contents($cache), true) : [];
            foreach (is_array($routes) ? $routes : [] as $route) {
                $short = $route['short_name'] ?? $route['route_short_name'] ?? '';
                if ($short !== '') $colors['bus|' . $short] = ['route_color' => $this->normalizeRouteColor($route['route_color'] ?? $route['color'] ?? null), 'route_text_color' => $this->normalizeRouteColor($route['route_text_color'] ?? $route['text_color'] ?? null, '#FFFFFF')];
            }
        }
        $nav = BASE_PATH . '/data/gtfs/cache/navigation/routes.json';
        $navRoutes = is_file($nav) ? json_decode((string)file_get_contents($nav), true) : [];
        foreach (is_array($navRoutes) ? $navRoutes : [] as $route) {
            $short = $route['short_name'] ?? $route['route_short_name'] ?? '';
            if ($short !== '') $colors['navigation|' . $short] = ['route_color' => $this->normalizeRouteColor($route['route_color'] ?? $route['color'] ?? null, '#5B5B5B'), 'route_text_color' => $this->normalizeRouteColor($route['route_text_color'] ?? $route['text_color'] ?? null, '#FFFFFF')];
        }
        echo json_encode($colors, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    private function normalizeRouteColor($value, string $fallback = '#5B5B5B'): string {
        $value = ltrim(trim((string)$value), '#');
        return preg_match('/^[0-9a-fA-F]{6}$/', $value) ? '#' . strtoupper($value) : $fallback;
    }

    function navigationPassages() {
        header('Content-Type: application/json');
        $stop = (string)($_GET['stop_id'] ?? $_GET['stop'] ?? '');
        $time = (string)($_GET['time'] ?? date('H:i:s'));
        if (strlen($time) === 5) $time .= ':00';
        echo json_encode($this->navigationPlanner()->getLinesForStop($stop, $time), JSON_INVALID_UTF8_SUBSTITUTE);
    }

    function navigationVehicles() {
        header('Content-Type: application/json');
        header('Cache-Control: public, max-age=2, stale-while-revalidate=8');
        require_once BASE_PATH . '/app/services/GtfsRealtime.php';
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        // La mappa ha bisogno solo delle posizioni. Il feed tripUpdates è
        // separato e può impiegare fino al timeout del download: scaricarlo
        // qui raddoppiava il tempo di risposta dell'intera mappa.
        $vehicles = ResponseCache::remember('realtime-vehicles-navigation', 3, function () {
            $items = GtfsRealtime::read('vehicles');
            return $items ?: GtfsRealtime::lastKnown('vehicles');
        });
        $this->checkGtfsRealign('navigation', $vehicles);
        $vehicles = $this->filterRequestedVehicles($vehicles);
        $tripsFile = BASE_PATH . '/data/gtfs/cache/navigation/trips.json';
        $routesFile = BASE_PATH . '/data/gtfs/cache/navigation/routes.json';
        $trips = is_file($tripsFile) ? json_decode((string) file_get_contents($tripsFile), true) : [];
        $routes = is_file($routesFile) ? json_decode((string) file_get_contents($routesFile), true) : [];
        foreach ($vehicles as &$vehicle) {
            $knownRoute = $routes[(string)($vehicle['route_id'] ?? '')] ?? [];
            $knownColor = $knownRoute['route_color'] ?? $knownRoute['color'] ?? '';
            if ($knownColor !== '') $vehicle['route_color'] = '#' . ltrim((string)$knownColor, '#');
            if (($vehicle['route_short_name'] ?? '') !== '') continue;
            $trip = $trips[$vehicle['trip_id'] ?? ''] ?? null;
            $routeId = $trip['route_id'] ?? '';
            $route = $routes[$routeId] ?? null;
            if ($route) {
                $vehicle['route_id'] = $routeId;
                $vehicle['route_short_name'] = $route['short_name'] ?? $route['route_short_name'] ?? '';
            }
        }
        unset($vehicle);
        echo json_encode($vehicles, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    function journeyUpdates() {
        require_once BASE_PATH . '/app/services/GtfsRealtime.php';
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        $ids = array_slice($this->requestedTripIds(), 0, 12);
        $result = [];
        foreach (['navigation', 'automobilistico'] as $service) {
            $wanted = array_filter($ids, fn($id) => str_starts_with($id, 'NAV_') === ($service === 'navigation'));
            if (!$wanted) continue;
            $updates = ResponseCache::remember('journey-'.$service, 15, fn() => GtfsRealtime::read('updates', $service));
            // Il numero finale del trip_id viene riassegnato a corse diverse a
            // ogni release del feed: la chiave sicura e' (release, sequenza).
            $normalize = static fn($id) => preg_match('/_(\d+_\d+)$/', (string)$id, $m) ? $m[1] : (string)$id;
            $lookup = [];
            foreach ($wanted as $id) $lookup[$normalize($id)] = $id;
            $trips = null;
            foreach ($updates as $update) {
                if (abs(time() - (int)($update['observed'] ?? 0)) > 180) continue;
                $trip = (string)($update['trip_id'] ?? '');
                $id = $lookup[$normalize($trip)] ?? null;
                if (!$id) continue;
                if ($trip === $id) { $result[$id] = $update; continue; }
                if (isset($result[$id])) continue;
                // Match per chiave release+sequenza (prefisso diverso, es.
                // AUT_LL_* vs AUT_ACTV_*): accetta solo se la route del feed
                // concorda con quella della corsa richiesta nel GTFS statico.
                if ($trips === null) {
                    $base = BASE_PATH . '/data/gtfs/cache' . ($service === 'navigation' ? '/navigation' : '');
                    $trips = is_file($base . '/trips.json') ? json_decode((string)file_get_contents($base . '/trips.json'), true) : [];
                    if (!is_array($trips)) $trips = [];
                }
                $updateRoute = (string)($update['route_id'] ?? '');
                $staticRoute = (string)($trips[$id]['route_id'] ?? '');
                if ($updateRoute !== '' && $staticRoute !== '' && $updateRoute !== $staticRoute) continue;
                $result[$id] = $update;
            }
        }
        echo json_encode($result);
    }

    function realtimeVehicles() {
        header('Content-Type: application/json');
        header('Cache-Control: public, max-age=2, stale-while-revalidate=8');
        $service = ($_GET['service'] ?? '') === 'automobilistico' ? 'automobilistico' : (($_GET['service'] ?? '') === 'navigation' ? 'navigation' : null);
        if ($service === null) { http_response_code(400); echo json_encode(['success'=>false,'error'=>'Servizio non valido']); return; }
        require_once BASE_PATH . '/app/services/GtfsRealtime.php';
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        $vehicles = ResponseCache::remember('realtime-vehicles-' . $service, 3, function () use ($service) {
            $items = GtfsRealtime::read('vehicles', $service);
            // Feed fermo o irraggiungibile: servi le ultime posizioni note
            // (marcate stale) invece di un elenco vuoto che farebbe cadere
            // l'intera mappa sulle posizioni stimate.
            if (!$items) $items = GtfsRealtime::lastKnown('vehicles', $service);
            $items = $this->enrichRealtimeVehicleTrips($items, $service);
            return $service === 'automobilistico' ? $this->guessBusRoutes($items) : $items;
        });
        $this->checkGtfsRealign($service, $vehicles);
        $selected = $this->filterRequestedVehicles($vehicles);
        // ?nearby=<metri>: oltre ai mezzi richiesti, restituisce anche quelli
        // entro il raggio da essi (es. i bus vicini alla corsa seguita).
        $nearbyRadius = min(2000.0, max(0.0, (float) ($_GET['nearby'] ?? 0)));
        if ($nearbyRadius > 0) $selected = $this->appendNearbyVehicles($selected, $vehicles, $nearbyRadius);
        echo json_encode(['success'=>true, 'service'=>$service, 'vehicles'=>$selected], JSON_INVALID_UTF8_SUBSTITUTE);
    }

    /**
     * Stime realtime per fermata di una corsa GTFS statica.
     * Sostituisce lo scraping di oraritemporeale.actv.it (protetto da WAF):
     * il feed GTFS-RT tripUpdates riporta gia' le previsioni per fermata.
     * L'associazione feed→corsa avviene per contenuto (stop_id + orari),
     * perche' gli id 800_* del feed non corrispondono ai 794_* dello statico.
     */
    function realtimeTripStops() {
        header('Content-Type: application/json');
        header('Cache-Control: public, max-age=5, stale-while-revalidate=10');
        $tripId = trim((string)($_GET['tripId'] ?? $_GET['trip_id'] ?? ''));
        $stopId = trim((string)($_GET['stopId'] ?? $_GET['stop_id'] ?? ''));
        $service = ($_GET['service'] ?? '') === 'navigation' ? 'navigation' : 'automobilistico';
        if ($tripId === '') { http_response_code(400); echo json_encode(['success'=>false,'error'=>'Missing tripId']); return; }
        require_once BASE_PATH . '/app/services/GtfsRealtime.php';
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        try {
            $result = ResponseCache::remember('realtime-trip-stops-' . $service . '-' . $tripId . '-' . $stopId, 15,
                fn() => $this->matchTripUpdates($tripId, $service, $stopId));
        } catch (Throwable $e) {
            $result = ['matched' => false];
        }
        echo json_encode(['success' => true] + $result, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    /**
     * Trova l'entita' tripUpdates che rappresenta la corsa statica $tripId:
     * stesso route_id, almeno il 60% delle fermate del feed presenti nel
     * percorso GTFS e scostamento mediano fra orario previsto e orario di
     * linea entro 15 minuti. Quando due candidati restano indistinguibili
     * per scostamento E per posizione della prima stima nel percorso,
     * l'associazione viene considerata ambigua e scartata.
     */
    private function matchTripUpdates(string $tripId, string $service, string $selectedStopId = ''): array {
        $db = $this->getDb();
        $stopTimes = $db->query(
            "SELECT stops.stop_name, stop_times.stop_id, stop_times.stop_sequence,
                    stop_times.arrival_time, stop_times.departure_time
             FROM stop_times JOIN stops ON stops.stop_id = stop_times.stop_id
             WHERE stop_times.trip_id = ? ORDER BY stop_times.stop_sequence",
            [$tripId]
        );
        if (!is_array($stopTimes) || !count($stopTimes)) return ['matched' => false];
        $tripRows = $db->query("SELECT route_id, trip_headsign FROM trips WHERE trip_id = ?", [$tripId]);
        $routeId = (string)($tripRows[0]['route_id'] ?? '');

        $normStopId = fn($id) => is_numeric($id) ? (string)(int)$id : (string)$id;
        $gtfsByStop = [];
        $gtfsIndex = [];
        foreach ($stopTimes as $i => $st) {
            $key = $normStopId($st['stop_id']);
            $gtfsByStop[$key] = $st;
            $gtfsIndex[$key] ??= $i;
        }

        // Il feed riporta epoch reali (UTC), le tabelle GTFS orari locali
        // Roma anche oltre le 24: si converte l'orario di linea in epoch.
        $romeMidnight = (new DateTime('today', new DateTimeZone('Europe/Rome')))->getTimestamp();
        $toEpoch = function ($hms) use ($romeMidnight) {
            if (!is_string($hms) || !preg_match('/^(\d+):(\d+)(?::(\d+))?$/', $hms, $m)) return null;
            return $romeMidnight + (int)$m[1] * 3600 + (int)$m[2] * 60 + (int)($m[3] ?? 0);
        };

        $candidates = [];
        foreach (GtfsRealtime::read('updates', $service) as $update) {
            if (($update['status'] ?? '') === 'cancelled') continue;
            if ($routeId !== '' && (string)($update['route_id'] ?? '') !== $routeId) continue;
            $stus = $update['stop_time_updates'] ?? [];
            if (!is_array($stus) || !count($stus)) continue;
            $matched = 0;
            $offsets = [];
            foreach ($stus as $stu) {
                $sid = (string)($stu['stop_id'] ?? '');
                if ($sid === '') continue;
                $stop = $gtfsByStop[$normStopId($sid)] ?? null;
                if ($stop === null) continue;
                $matched++;
                $isArrival = is_array($stu['arrival'] ?? null) && isset($stu['arrival']['time']);
                $event = $isArrival ? $stu['arrival'] : ($stu['departure'] ?? null);
                if (!is_array($event) || !isset($event['time'])) continue;
                $scheduled = $toEpoch($isArrival ? ($stop['arrival_time'] ?? null) : ($stop['departure_time'] ?? null))
                    ?? $toEpoch($stop['arrival_time'] ?? null);
                if ($scheduled === null) continue;
                // Il ritardo effettivo vs orario di linea discrimina la corsa:
                // corse diverse della stessa linea distano di un headway.
                $offsets[] = abs((int)$event['time'] - $scheduled);
            }
            if ($matched < 2 || !count($offsets)) continue;
            sort($offsets);
            $firstKey = isset($stus[0]['stop_id']) ? $normStopId($stus[0]['stop_id']) : '';
            $candidates[] = [
                'update' => $update,
                'matched' => $matched,
                'coverage' => $matched / count($stus),
                'offset' => $offsets[intdiv(count($offsets), 2)],
                'firstIdx' => $gtfsIndex[$firstKey] ?? null,
            ];
        }

        // Scostamento orario come ordinamento primario; la posizione della
        // prima stima serve solo a disambiguare corse con offset simile.
        usort($candidates, fn($a, $b) => $a['offset'] <=> $b['offset'] ?: $b['matched'] <=> $a['matched']);
        $best = null;
        foreach ($candidates as $candidate) {
            // Offset = scostamento medio delle stime dall'orario di linea:
            // accetta fino a 15 minuti di ritardo effettivo della corsa.
            if ($candidate['coverage'] < 0.6 || $candidate['offset'] > 900) break;
            $best = $candidate;
            break;
        }
        if ($best !== null) {
            foreach (array_slice($candidates, 1) as $other) {
                if ($other['coverage'] < 0.6 || $other['offset'] > 900) continue;
                $closeInTime = abs($other['offset'] - $best['offset']) < 240;
                $closeInPosition = $best['firstIdx'] !== null && $other['firstIdx'] !== null
                    ? abs($other['firstIdx'] - $best['firstIdx']) < 4
                    : true;
                // Due corse indistinguibili sia per orario sia per posizione:
                // meglio nessuna stima piuttosto che quella della corsa errata.
                if ($closeInTime && $closeInPosition) { $best = null; break; }
            }
        }
        if ($best === null) return ['matched' => false];

        $update = $best['update'];
        $stops = [];
        foreach ($update['stop_time_updates'] as $stu) {
            $sid = (string)($stu['stop_id'] ?? '');
            $event = (is_array($stu['arrival'] ?? null) && isset($stu['arrival']['time']))
                ? $stu['arrival'] : ($stu['departure'] ?? null);
            if (!is_array($event) || !isset($event['time'])) continue;
            $stop = $gtfsByStop[$normStopId($sid)] ?? null;
            $stops[] = [
                'stop_id' => $sid,
                'stop_sequence' => $stu['stop_sequence'] ?? null,
                'stop_name' => $stop['stop_name'] ?? null,
                'time' => (int)$event['time'],
                'delay' => (int)($event['delay'] ?? 0),
                'schedule_relationship' => $stu['schedule_relationship'] ?? null,
            ];
        }

        return [
            'matched' => true,
            'feed_trip_id' => (string)($update['trip_id'] ?? ''),
            'vehicle_id' => (string)($update['vehicle_id'] ?? ''),
            'status' => (string)($update['status'] ?? 'scheduled'),
            'delay_seconds' => (int)($update['delay_seconds'] ?? 0),
            'stops' => $stops,
        ];
    }

    private function enrichRealtimeVehicleTrips(array $vehicles, string $service): array {
        $base = BASE_PATH . '/data/gtfs/cache' . ($service === 'navigation' ? '/navigation' : '');
        $trips = is_file($base . '/trips.json') ? json_decode((string)file_get_contents($base . '/trips.json'), true) : [];
        $routes = is_file($base . '/routes.json') ? json_decode((string)file_get_contents($base . '/routes.json'), true) : [];
        if (!is_array($trips)) $trips = [];
        if (!is_array($routes)) $routes = [];
        // Il feed RT usa prefissi diversi dal GTFS statico (es. AUT_LL_800_*
        // vs AUT_ACTV_800_*). L'identita' della corsa e' la coppia
        // (release, sequenza): il numero finale viene riassegnato a corse
        // diverse a ogni release del feed, quindi un match per solo suffisso
        // attribuisce al mezzo linea e destinazione di un'altra corsa.
        $tripByKey = [];
        foreach ($trips as $tid => $_t) {
            if (preg_match('/_(\d+_\d+)$/', (string)$tid, $m)) $tripByKey[$m[1]] = (string)$tid;
        }
        foreach ($vehicles as &$vehicle) {
            $vid = (string)($vehicle['trip_id'] ?? '');
            if ($vid !== '' && !isset($trips[$vid]) && preg_match('/_(\d+_\d+)$/', $vid, $m) && isset($tripByKey[$m[1]])) {
                $candidate = $tripByKey[$m[1]];
                $rtRoute = (string)($vehicle['route_id'] ?? '');
                $staticRoute = (string)($trips[$candidate]['route_id'] ?? '');
                // La route_id del TripDescriptor RT e' stabile tra release:
                // se non concorda, il candidato appartiene a un'altra linea.
                if ($rtRoute === '' || $staticRoute === '' || $rtRoute === $staticRoute) {
                    $vehicle['trip_id'] = $candidate;
                    $vehicle['trip_id_rt'] = $vid;
                }
            }
            $trip = $trips[(string)($vehicle['trip_id'] ?? '')] ?? null;
            $routeId = (string)((is_array($trip) ? ($trip['route_id'] ?? null) : null) ?? $vehicle['route_id'] ?? '');
            $route = is_array($routes[$routeId] ?? null) ? $routes[$routeId] : [];
            $vehicle['route_id'] = $routeId;
            $vehicle['route_short_name'] = (string)($route['short_name'] ?? $route['route_short_name'] ?? $vehicle['route_short_name'] ?? $routeId);
            $vehicle['route_long_name'] = (string)($route['long_name'] ?? $route['route_long_name'] ?? '');
            if (is_array($trip)) $vehicle['trip_headsign'] = (string)($trip['headsign'] ?? $trip['trip_headsign'] ?? '');
            $color = (string)($route['route_color'] ?? $route['color'] ?? '');
            if ($color !== '') $vehicle['route_color'] = '#' . ltrim($color, '#');
        }
        unset($vehicle);
        if ($service === 'automobilistico') {
            $missingIds = array_values(array_unique(array_filter(array_map(
                static fn($vehicle) => empty($vehicle['trip_headsign']) ? (string)($vehicle['trip_id'] ?? '') : '',
                $vehicles
            ))));
            if ($missingIds) {
                try {
                    $placeholders = implode(',', array_fill(0, count($missingIds), '?'));
                    $rows = $this->getDb()->query(
                        "SELECT t.trip_id, t.trip_headsign, t.route_id, r.route_short_name, r.route_long_name, r.route_color
                         FROM trips t JOIN routes r ON r.route_id = t.route_id
                         WHERE t.trip_id IN ($placeholders)",
                        $missingIds
                    );
                    $byTrip = array_column($rows, null, 'trip_id');
                    foreach ($vehicles as &$vehicle) {
                        $row = $byTrip[(string)($vehicle['trip_id'] ?? '')] ?? null;
                        if (!is_array($row)) continue;
                        $vehicle['trip_headsign'] = (string)($row['trip_headsign'] ?? '');
                        $vehicle['route_id'] = (string)($row['route_id'] ?? $vehicle['route_id'] ?? '');
                        $vehicle['route_short_name'] = (string)($row['route_short_name'] ?? $vehicle['route_short_name'] ?? '');
                        $vehicle['route_long_name'] = (string)($row['route_long_name'] ?? $vehicle['route_long_name'] ?? '');
                        $color = (string)($row['route_color'] ?? '');
                        if ($color !== '') $vehicle['route_color'] = '#' . ltrim($color, '#');
                    }
                    unset($vehicle);
                } catch (Throwable $e) {
                    // Il feed posizioni deve restare disponibile anche senza DB.
                }
            }
        }
        return $vehicles;
    }

    /**
     * Se i trip_id del feed realtime appartengono a una release GTFS diversa
     * dallo statico pubblicato, i resolver attribuirebbero le corse a caso:
     * il manager ne avvia il riallineamento in background. Best-effort.
     */
    private function checkGtfsRealign(string $service, array $vehicles): void
    {
        try {
            $ids = [];
            foreach ($vehicles as $vehicle) {
                // Posizioni di un feed fermo (stale): non indicano la release corrente.
                if (!empty($vehicle['stale'])) continue;
                $id = (string) ($vehicle['trip_id_rt'] ?? $vehicle['trip_id'] ?? '');
                if ($id !== '') $ids[] = $id;
            }
            if (!$ids) return;
            require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';
            (new GtfsUpdateManager())->maybeAutoRealign($service, $ids);
        } catch (Throwable $e) {
            // Il feed posizioni deve restare veloce anche se il check fallisce.
        }
    }

    private function requestedTripIds(): array {
        $raw = (string)($_GET['tripIds'] ?? $_GET['tripId'] ?? '');
        return array_slice(array_values(array_unique(array_filter(array_map('trim', explode(',', $raw))))), 0, 100);
    }

    private function filterRequestedVehicles(array $vehicles): array {
        $trips = $this->requestedTripIds();
        $routes = array_slice(array_values(array_unique(array_filter(array_map(
            'trim', explode(',', (string)($_GET['routeIds'] ?? $_GET['routeId'] ?? ''))
        )))), 0, 50);
        if (!$trips && !$routes) return $vehicles;
        $wantedTrips = array_fill_keys($trips, true);
        $wantedRoutes = array_fill_keys($routes, true);
        $key = static function ($id) {
            return preg_match('/_(\d+_\d+)$/', (string)$id, $m) ? $m[1] : (string)$id;
        };
        $wantedKeys = array_fill_keys(array_map($key, $trips), true);
        return array_values(array_filter($vehicles, static function ($vehicle) use ($wantedTrips, $wantedKeys, $wantedRoutes, $key) {
            return isset($wantedTrips[(string)($vehicle['trip_id'] ?? '')])
                || isset($wantedTrips[(string)($vehicle['trip_id_rt'] ?? '')])
                || isset($wantedKeys[$key($vehicle['trip_id'] ?? '')])
                || isset($wantedKeys[$key($vehicle['trip_id_rt'] ?? '')])
                || isset($wantedRoutes[(string)($vehicle['route_id'] ?? '')]);
        }));
    }

    /**
     * Aggiunge a $selected i veicoli di $all entro $radius metri da uno dei
     * veicoli gia' selezionati, marcati con nearby=true e la distanza minima.
     * Senza posizione dei selezionati non c'e' un riferimento: nessun extra.
     */
    private function appendNearbyVehicles(array $selected, array $all, float $radius): array {
        $anchors = [];
        $seen = [];
        foreach ($selected as $vehicle) {
            $seen[$this->vehicleIdentityKey($vehicle)] = true;
            $lat = $vehicle['vehicle_position']['lat'] ?? null;
            $lon = $vehicle['vehicle_position']['lon'] ?? null;
            if (is_numeric($lat) && is_numeric($lon)) $anchors[] = [(float) $lat, (float) $lon];
        }
        if (!$anchors) return $selected;
        foreach ($all as $vehicle) {
            $key = $this->vehicleIdentityKey($vehicle);
            if (isset($seen[$key])) continue;
            $lat = $vehicle['vehicle_position']['lat'] ?? null;
            $lon = $vehicle['vehicle_position']['lon'] ?? null;
            if (!is_numeric($lat) || !is_numeric($lon)) continue;
            $lat = (float) $lat;
            $lon = (float) $lon;
            $best = null;
            foreach ($anchors as [$anchorLat, $anchorLon]) {
                $distance = hypot(($lat - $anchorLat) * 111320, ($lon - $anchorLon) * 111320 * cos(deg2rad($lat)));
                if ($best === null || $distance < $best) $best = $distance;
            }
            if ($best === null || $best > $radius) continue;
            $vehicle['nearby'] = true;
            $vehicle['nearby_distance_m'] = (int) round($best);
            $selected[] = $vehicle;
            $seen[$key] = true;
        }
        return $selected;
    }

    private function vehicleIdentityKey(array $vehicle): string {
        return implode('|', [
            (string) ($vehicle['entity_id'] ?? ''),
            (string) ($vehicle['vehicle_id'] ?? ''),
            (string) ($vehicle['trip_id'] ?? ''),
        ]);
    }

    private function guessBusRoutes(array $vehicles): array {
        $base = BASE_PATH . '/data/gtfs/cache';
        $stops = is_file($base . '/stops.json') ? json_decode((string)file_get_contents($base . '/stops.json'), true) : [];
        $index = is_file($base . '/stop_routes_index.json') ? json_decode((string)file_get_contents($base . '/stop_routes_index.json'), true) : [];
        $routes = is_file($base . '/routes.json') ? json_decode((string)file_get_contents($base . '/routes.json'), true) : [];
        if (!is_array($stops) || !is_array($index) || !is_array($routes)) return $vehicles;
        // Griglia di circa 220 m: la ricerca usa solo la cella del mezzo e le
        // otto adiacenti invece di scansionare tutte le fermate.
        $grid = [];
        foreach ($stops as $stopId => $stop) {
            $lat = (float)($stop['lat'] ?? $stop['stop_lat'] ?? 0);
            $lon = (float)($stop['lon'] ?? $stop['stop_lon'] ?? 0);
            if (!$lat || !$lon) continue;
            $grid[(int)floor($lat / .002) . ':' . (int)floor($lon / .003)][] = [(string)$stopId, $lat, $lon];
        }
        foreach ($vehicles as &$vehicle) {
            if (($vehicle['route_short_name'] ?? '') !== '') continue;
            $lat = (float)($vehicle['vehicle_position']['lat'] ?? 0);
            $lon = (float)($vehicle['vehicle_position']['lon'] ?? 0);
            if (!$lat || !$lon) continue;
            $nearest = null; $distance = PHP_FLOAT_MAX;
            $cellLat = (int)floor($lat / .002); $cellLon = (int)floor($lon / .003);
            for ($dy = -1; $dy <= 1; $dy++) for ($dx = -1; $dx <= 1; $dx++) {
                foreach ($grid[($cellLat + $dy) . ':' . ($cellLon + $dx)] ?? [] as [$stopId, $stopLat, $stopLon]) {
                    $dLat = ($lat - $stopLat) * 111320; $dLon = ($lon - $stopLon) * 111320 * cos(deg2rad($lat));
                    $d = hypot($dLat, $dLon);
                    if ($d < $distance) { $distance = $d; $nearest = $stopId; }
                }
            }
            $candidate = $nearest !== null ? ($index[$nearest] ?? []) : [];
            if ($distance <= 180 && is_array($candidate) && count($candidate)) {
                $routeId = (string)reset($candidate); $route = $routes[$routeId] ?? [];
                $short = $route['short_name'] ?? $route['route_short_name'] ?? '';
                if ($short !== '') {
                    $vehicle['route_id'] = $routeId; $vehicle['route_short_name'] = $short;
                    $vehicle['route_color'] = '#' . ltrim((string)($route['route_color'] ?? $route['color'] ?? ''), '#');
                    $vehicle['route_guess'] = true; $vehicle['route_guess_distance_m'] = round($distance);
                }
            }
        }
        unset($vehicle);
        return $vehicles;
    }

    /**
     * Fallback per la mappa quando il database non è raggiungibile.
     * I dati GTFS già presenti in cache contengono comunque le fermate ordinate
     * di ogni corsa e permettono di disegnare una geometria fermata-fermata.
     */
    private function linesShapesFromCache(): array {
        $service = ($_GET['service'] ?? '') === 'navigation' ? 'navigation' : 'automobilistico';
        $cacheDir = BASE_PATH . '/data/gtfs/cache/' . $service;
        if ($service === 'automobilistico' && !is_file($cacheDir . '/routes.json')) $cacheDir = BASE_PATH . '/data/gtfs/cache';
        $routesFile = $cacheDir . '/routes.json';
        $stopsFile = $cacheDir . '/stops.json';
        $tripsDir = $cacheDir . '/routes';

        if (!is_file($routesFile) || !is_file($stopsFile) || !is_dir($tripsDir)) {
            return [];
        }

        $routes = json_decode((string) file_get_contents($routesFile), true);
        $stops = json_decode((string) file_get_contents($stopsFile), true);
        $tripsFile = $cacheDir . '/trips.json';
        $tripsCache = is_file($tripsFile) ? json_decode((string) file_get_contents($tripsFile), true) : [];
        if (!is_array($routes) || !is_array($stops)) return [];
        if (!is_array($tripsCache)) $tripsCache = [];

        $targetLine = trim((string) ($_GET['line'] ?? ''));
        $targetTripId = trim((string) ($_GET['tripId'] ?? $_GET['trip_id'] ?? ''));
        $targetTripIds = array_values(array_unique(array_filter(array_map(
            'trim', explode(',', (string) ($_GET['tripIds'] ?? ''))
        ), fn($id) => $id !== '')));
        if ($targetTripId !== '') array_unshift($targetTripIds, $targetTripId);
        $targetTripIds = array_values(array_unique($targetTripIds));

        $tripGroupById = [];
        foreach (array_values(array_filter(explode('|', (string) ($_GET['tripGroups'] ?? '')))) as $index => $group) {
            $number = $index + 1;
            if (preg_match('/^(\d+):(.*)$/', $group, $matches)) {
                $number = (int) $matches[1];
                $group = $matches[2];
            }
            foreach (array_filter(array_map('trim', explode(',', $group))) as $id) {
                $tripGroupById[$id] = $number;
            }
        }

        $result = [];
        foreach ($routes as $routeId => $route) {
            if (!is_array($route)) continue;
            $shortName = (string) ($route['short_name'] ?? '');
            if ($targetLine !== '' && $shortName !== $targetLine) continue;

            $safeRouteId = preg_replace('/[^a-zA-Z0-9_-]/', '_', (string)$routeId);
            $file = $tripsDir . '/route_' . $safeRouteId . '.json';
            if (!is_file($file)) continue;
            $trips = json_decode((string) file_get_contents($file), true);
            if (!is_array($trips)) continue;

            $selected = $targetTripIds
                ? array_intersect_key($trips, array_fill_keys($targetTripIds, true))
                : array_slice($trips, 0, 1, true);

            foreach ($selected as $tripId => $tripStops) {
                if (!is_array($tripStops)) continue;
                $path = [];
                usort($tripStops, fn($a, $b) => ((int) ($a['stop_sequence'] ?? 0)) <=> ((int) ($b['stop_sequence'] ?? 0)));
                foreach ($tripStops as $tripStop) {
                    $stopId = (string) ($tripStop['stop_id'] ?? '');
                    $stop = $stops[$stopId] ?? null;
                    if (!is_array($stop) || !isset($stop['lat'], $stop['lon'])) continue;
                    $path[] = [
                        'stop_id' => $stopId,
                        'lat' => (float) $stop['lat'],
                        'lng' => (float) $stop['lon'],
                        'name' => (string) ($stop['name'] ?? ''),
                        'arrival_time' => $tripStop['arrival_time'] ?? null,
                        'departure_time' => $tripStop['departure_time'] ?? null
                    ];
                }
                if (count($path) < 2) continue;
                $tripMeta = is_array($tripsCache[$tripId] ?? null) ? $tripsCache[$tripId] : [];
                $shapeId = (string) ($tripMeta['shape_id'] ?? '');
                $shape = [];
                if ($shapeId !== '') {
                    $safeShapeId = preg_replace('/[^a-zA-Z0-9_-]/', '_', $shapeId);
                    $shapeFile = $cacheDir . '/shapes/shape_' . $safeShapeId . '.json';
                    if (is_file($shapeFile)) {
                        $shape = json_decode((string) file_get_contents($shapeFile), true) ?: [];
                    }
                }
                $key = (string) $routeId . '|' . (string) $tripId;
                $result[$key] = [
                    'route_id' => (string) $routeId,
                    'trip_id' => (string) $tripId,
                    'group_number' => $tripGroupById[(string) $tripId] ?? null,
                    'route_short_name' => $shortName,
                    'route_long_name' => (string) ($route['long_name'] ?? ''),
                    'service' => $route['service'] ?? $service,
                    'mode' => $route['mode'] ?? ($service === 'navigation' ? 'water' : 'bus'),
                    'route_color' => $route['route_color'] ?? $route['color'] ?? null,
                    'shape_id' => $shapeId !== '' ? $shapeId : null,
                    'path' => $path,
                    'shape' => $shape
                ];
            }
        }

        return array_values($result);
    }

    // Refactored from Controller::linesShapes to use DB
    function linesShapes() {
        $outputLevel = ob_get_level();
        ob_start();
        $emitJson = static function ($payload) use ($outputLevel): void {
            while (ob_get_level() > $outputLevel) ob_end_clean();
            echo json_encode($payload, JSON_INVALID_UTF8_SUBSTITUTE);
        };
        header('Content-Type: application/json');
        if (($_GET['cache'] ?? '') === '1') {
            header('Cache-Control: public, max-age=3600, stale-while-revalidate=86400');
            $emitJson($this->linesShapesFromCache());
            return;
        }
        if (($_GET['service'] ?? '') === 'navigation') {
            try {
                $emitJson($this->linesShapesFromCache());
            } catch (Throwable $e) {
                http_response_code(500);
                $emitJson(['success' => false, 'error' => 'Cache Navigazione non disponibile']);
            }
            return;
        }
        try {
        require_once BASE_PATH . '/app/services/RoadSnapper.php';
        ini_set('memory_limit', '256M');
        set_time_limit(120); // Give DB more time if needed

        $db = $this->getDb();

        // 1. Definisci i parametri opzionali
        $targetLine = $_GET['line'] ?? null;
        $targetTripId = $_GET['tripId'] ?? $_GET['trip_id'] ?? null; // Supporta entrambi i naming
        $rawTripGroups = array_values(array_filter(explode('|', (string) ($_GET['tripGroups'] ?? ''))));
        $tripGroupById = [];
        foreach ($rawTripGroups as $groupIndex => $rawGroup) {
            $groupNumber = $groupIndex + 1;
            if (preg_match('/^(\d+):(.*)$/', $rawGroup, $matches)) {
                $groupNumber = (int) $matches[1];
                $rawGroup = $matches[2];
            }
            foreach (array_filter(array_map('trim', explode(',', $rawGroup))) as $id) {
                $tripGroupById[(string) $id] = $groupNumber;
            }
        }
        $targetTripIds = array_values(array_unique(array_filter(array_map(
            'trim',
            explode(',', (string) ($_GET['tripIds'] ?? ''))
        ), fn($id) => $id !== '')));
        $targetTripIds = array_values(array_unique(array_merge($targetTripIds, array_keys($tripGroupById))));
        if ($targetTripId) {
            array_unshift($targetTripIds, $targetTripId);
            $targetTripIds = array_values(array_unique($targetTripIds));
        }

        // Indica se stiamo filtrando su una corsa/linea specifica: in tal caso
        // includiamo anche la "shape" snappata sulle strade (shapes_refined),
        // come fa la live-map. Per la vista "tutte le linee" restiamo sui
        // segmenti fermata-fermata per non appesantire la risposta.
        $isFiltered = !empty($targetTripIds) || $targetLine;

        // Costruzione dinamica della query
        // Caso A: uno o più Trip ID
        if (!empty($targetTripIds)) {
            $tripPlaceholders = implode(',', array_fill(0, count($targetTripIds), '?'));
            $sql = "
                SELECT
                    t.trip_id,
                    r.route_id,
                    r.route_short_name,
                    r.route_long_name,
                    r.route_color AS route_color,
                    t.shape_id AS shape_id,
                    st.stop_id AS stop_id,
                    s.stop_lat AS lat,
                    s.stop_lon AS lng,
                    st.arrival_time AS arrival_time,
                    st.departure_time AS departure_time,
                    s.stop_name AS name
                FROM trips t
                JOIN routes r ON t.route_id = r.route_id
                JOIN stop_times st ON t.trip_id = st.trip_id
                JOIN stops s ON st.stop_id = s.stop_id
                WHERE t.trip_id IN ($tripPlaceholders)
                ORDER BY t.trip_id, st.stop_sequence ASC
            ";
            $results = $db->query($sql, $targetTripIds);
        }
        // Caso B: Specifica Linea
        elseif ($targetLine) {
            $sql = "
                SELECT
                    r.route_id,
                    r.route_short_name,
                    r.route_long_name,
                    r.route_color AS route_color,
                    tr.shape_id AS shape_id,
                    st.stop_id AS stop_id,
                    s.stop_lat AS lat,
                    s.stop_lon AS lng,
                    st.arrival_time AS arrival_time,
                    st.departure_time AS departure_time,
                    s.stop_name AS name
                FROM routes r
                JOIN (
                    SELECT route_id, MIN(trip_id) as representative_trip_id
                    FROM trips
                    GROUP BY route_id
                ) t_rep ON r.route_id = t_rep.route_id
                JOIN trips tr ON tr.trip_id = t_rep.representative_trip_id
                JOIN stop_times st ON t_rep.representative_trip_id = st.trip_id
                JOIN stops s ON st.stop_id = s.stop_id
                WHERE r.route_short_name = ?
                ORDER BY r.route_id, st.stop_sequence ASC
            ";
            $results = $db->query($sql, [$targetLine]);
        }
        // Caso C: Tutte le linee (Default)
        else {
            $sql = "
                SELECT
                    r.route_id,
                    r.route_short_name,
                    r.route_long_name,
                    r.route_color AS route_color,
                    st.stop_id AS stop_id,
                    s.stop_lat AS lat,
                    s.stop_lon AS lng,
                    st.arrival_time AS arrival_time,
                    st.departure_time AS departure_time,
                    s.stop_name AS name
                FROM routes r
                JOIN (
                    SELECT route_id, MIN(trip_id) as representative_trip_id
                    FROM trips
                    GROUP BY route_id
                ) t_rep ON r.route_id = t_rep.route_id
                JOIN stop_times st ON t_rep.representative_trip_id = st.trip_id
                JOIN stops s ON st.stop_id = s.stop_id
                ORDER BY r.route_id, st.stop_sequence ASC
            ";
            $results = $db->query($sql);
        }

        $routesMap = [];

        // 2. Raggruppamento dei dati lato PHP
        // Con più trip della stessa linea, il trip_id deve restare parte della
        // chiave per evitare di fondere percorsi distinti in un'unica polilinea.
        foreach ($results as $row) {
            $routeKey = isset($row['trip_id'])
                ? $row['route_id'] . '|' . $row['trip_id']
                : $row['route_id'];

            // Se non abbiamo ancora inizializzato questa rotta nell'array, facciamolo
            if (!isset($routesMap[$routeKey])) {
                $routesMap[$routeKey] = [
                    'route_id' => $row['route_id'],
                    'trip_id' => $row['trip_id'] ?? null,
                    'group_number' => isset($row['trip_id']) ? ($tripGroupById[(string) $row['trip_id']] ?? null) : null,
                    'route_short_name' => $row['route_short_name'],
                    'route_long_name' => $row['route_long_name'],
                    'route_color' => $row['route_color'] ?? null,
                    'shape_id' => $row['shape_id'] ?? null,
                    'path' => []
                ];
            }

            // Aggiungiamo la fermata all'array 'path' della rotta corrente
            $routesMap[$routeKey]['path'][] = [
                'stop_id' => (string) ($row['stop_id'] ?? ''),
                'lat' => $row['lat'],
                'lng' => $row['lng'],
                'name' => $row['name'],
                'arrival_time' => $row['arrival_time'] ?? null,
                'departure_time' => $row['departure_time'] ?? null
            ];
        }

        // 2b. Se filtrato, carica le shape snappate sulle strade da shapes_refined
        // e allegale come 'shape' (lista di punti lat/lng) ad ogni rotta.
        if ($isFiltered) {
            $shapeIds = [];
            foreach ($routesMap as $r) {
                if (!empty($r['shape_id'])) {
                    $shapeIds[$r['shape_id']] = true;
                }
            }
            $shapeIds = array_keys($shapeIds);

            $pointsByShape = [];
            if (!empty($shapeIds)) {
                $ph = implode(',', array_fill(0, count($shapeIds), '?'));
                $shapeRows = $db->query(
                    "SELECT shape_id, lat, lng
                     FROM shapes_refined
                     WHERE shape_id IN ($ph)
                     ORDER BY shape_id, sequence ASC",
                    $shapeIds
                );
                foreach ($shapeRows as $sr) {
                    $pointsByShape[$sr['shape_id']][] = [
                        'lat' => (float) $sr['lat'],
                        'lng' => (float) $sr['lng'],
                    ];
                }
            }

            foreach ($routesMap as $rid => $r) {
                $sid = $r['shape_id'] ?? null;
                $routesMap[$rid]['shape'] = ($sid && isset($pointsByShape[$sid])) ? $pointsByShape[$sid] : [];
            }
        }

        // 3. Reset delle chiavi dell'array per ottenere un JSON array pulito (es. [ {...}, {...} ])
        $shapes = array_values($routesMap);

        // Se il database non contiene ancora la corsa appena usata dal
        // planner, usa la cache GTFS per non perdere la geometria del bus.
        if ($isFiltered && !empty($targetTripIds)) {
            $fallback = $this->linesShapesFromCache();
            $foundTripIds = array_flip(array_map(fn($shape) => (string) ($shape['trip_id'] ?? ''), $shapes));
            foreach ($fallback as $shape) {
                $tripId = (string) ($shape['trip_id'] ?? '');
                if ($tripId !== '' && !isset($foundTripIds[$tripId])) {
                    $shapes[] = $shape;
                }
            }
            if (!empty($shapes)) {
                $shapes = array_values($shapes);
            }
        }

        // Preferisce la shape stradale già presente. Solo se manca, prova lo
        // snapping on-the-fly e persiste il risultato per le richieste future.
        // ATTENZIONE: lo snap chiama un servizio esterno (OSRM) — nella vista
        // "tutte le linee" farebbe ~100 richieste HTTP seriali e l'endpoint
        // andrebbe in timeout (504). Si applica solo alle richieste filtrate.
        if ($isFiltered && ($_GET['snap'] ?? '1') !== '0') foreach ($shapes as &$shape) {
            if (($shape['service'] ?? 'automobilistico') === 'navigation') continue;
            if (!empty($shape['shape']) || count($shape['path'] ?? []) < 2) continue;

            $shapeId = (string) ($shape['shape_id'] ?? '');
            if ($shapeId === '') {
                $shapeId = 'onfly_' . sha1((string) ($shape['trip_id'] ?? $shape['route_id'] ?? ''));
                $shape['shape_id'] = $shapeId;
            }
            $snapped = RoadSnapper::snap($shape['path']);
            if (!$snapped) continue;
            $shape['shape'] = $snapped;

            try {
                $db->query("CREATE TABLE IF NOT EXISTS shapes_refined (
                    id INT AUTO_INCREMENT PRIMARY KEY,
                    shape_id VARCHAR(100) NOT NULL,
                    lat DECIMAL(10,8) NOT NULL,
                    lng DECIMAL(11,8) NOT NULL,
                    sequence INT NOT NULL,
                    dist_traveled DOUBLE NULL,
                    INDEX idx_shape_id (shape_id)
                )");
                $existing = $db->query("SELECT shape_id FROM shapes_refined WHERE shape_id = ? LIMIT 1", [$shapeId]);
                if (empty($existing)) {
                    foreach ($snapped as $sequence => $point) {
                        $db->query(
                            "INSERT INTO shapes_refined (shape_id, lat, lng, sequence, dist_traveled) VALUES (?, ?, ?, ?, ?)",
                            [$shapeId, $point['lat'], $point['lng'], $sequence, null]
                        );
                    }
                }
            } catch (Throwable $persistError) {
                Logger::log('PHP_ERROR', 'Road snap persist: ' . $persistError->getMessage());
            }
        }
        unset($shape);

        $payload = json_encode($shapes, JSON_INVALID_UTF8_SUBSTITUTE);
        if ($payload === false) {
            throw new RuntimeException('Impossibile serializzare le geometrie delle linee');
        }
        $emitJson($shapes);
        } catch (Throwable $e) {
            Logger::log('PHP_ERROR', 'linesShapes: ' . $e->getMessage());
            try {
                $fallback = $this->linesShapesFromCache();
                if (!empty($fallback)) {
                    $emitJson($fallback);
                    return;
                }
            } catch (Throwable $fallbackError) {
                Logger::log('PHP_ERROR', 'linesShapes fallback: ' . $fallbackError->getMessage());
            }
            http_response_code(500);
            $emitJson([
                'success' => false,
                'error' => 'Errore nel caricamento delle geometrie delle linee'
            ]);
        }
    }

    // Refactored from Controller::tripStops to use DB
    function tripStops() {
        $line = $_GET['line'] ?? '';
        $dest = $_GET['dest'] ?? '';

        if (!$line) {
            header('HTTP/1.1 400 Bad Request');
            echo json_encode(['error' => 'Missing line parameter']);
            return;
        }

        $db = $this->getDb();

        // 1. Find route by short name
        // Use exact match for safely
        $routeQuery = "SELECT route_id FROM routes WHERE route_short_name = ?";
        $routes = $db->query($routeQuery, [$line]);

        if (empty($routes)) {
            header('HTTP/1.1 404 Not Found');
            echo json_encode(['error' => 'Route not found']);
            return;
        }

        $targetRouteId = $routes[0]['route_id'];

        $selectedTripId = null;

        if ($dest) {
            $tripByHeadsign = $db->query("SELECT trip_id FROM trips WHERE route_id = ? AND trip_headsign LIKE ? LIMIT 1", [$targetRouteId, "%$dest%"]);

            if (!empty($tripByHeadsign)) {
                $selectedTripId = $tripByHeadsign[0]['trip_id'];
            } else {
                $deepQuery = "
                    SELECT t.trip_id
                    FROM trips t
                    WHERE t.route_id = ?
                    AND (
                        SELECT s.stop_name
                        FROM stop_times st
                        JOIN stops s ON st.stop_id = s.stop_id
                        WHERE st.trip_id = t.trip_id
                        ORDER BY st.stop_sequence DESC
                        LIMIT 1
                    ) LIKE ?
                    LIMIT 1
                ";
                $trips = $db->query($deepQuery, [$targetRouteId, "%$dest%"]);
                if (!empty($trips)) {
                    $selectedTripId = $trips[0]['trip_id'];
                }
            }
        }

        if (!$selectedTripId) {
            $trips = $db->query("SELECT trip_id FROM trips WHERE route_id = ? LIMIT 1", [$targetRouteId]);
            if (!empty($trips)) {
                $selectedTripId = $trips[0]['trip_id'];
            }
        }

        if (!$selectedTripId) {
            header('HTTP/1.1 404 Not Found');
            echo json_encode(['error' => 'Trips not found']);
            return;
        }

        // 3. Get stops for selected trip
        $stopsQuery = "
            SELECT
                s.stop_id as id,
                s.stop_name as name,
                s.stop_lat as lat,
                s.stop_lon as lng,
                st.departure_time as time
            FROM stop_times st
            JOIN stops s ON st.stop_id = s.stop_id
            WHERE st.trip_id = ?
            ORDER BY st.stop_sequence ASC
        ";

        $stops = $db->query($stopsQuery, [$selectedTripId]);

        // Format time to HH:MM (substr)
        foreach ($stops as &$stop) {
            $stop['time'] = substr($stop['time'], 0, 5);
        }

        header('Content-Type: application/json');
        echo json_encode($stops);
    }

    function logJsError() {
        $data = json_decode(file_get_contents('php://input'), true);
        if ($data) {
            if (!class_exists('Logger')) {
                require_once BASE_PATH . '/app/services/Logger.php';
            }
            Logger::log(
                'JS_ERROR',
                $data['message'] ?? 'Unknown JS error',
                $data['url'] ?? null,
                $data['line'] ?? null,
                $data['stack'] ?? null,
                ['userAgent' => $_SERVER['HTTP_USER_AGENT'] ?? null]
            );
            echo json_encode(['success' => true]);
        } else {
            header('HTTP/1.1 400 Bad Request');
            echo json_encode(['error' => 'Invalid data']);
        }
    }

    function gtfsResolve() {
        $tableJoins = "
            INNER JOIN trips ON routes.route_id = trips.route_id
            INNER JOIN stop_times ON trips.trip_id = stop_times.trip_id
            INNER JOIN stops ON stop_times.stop_id = stops.stop_id
            INNER JOIN calendar ON trips.service_id = calendar.service_id
            ";

        // The view expects $db variable to be available
        $db = $this->getDb($tableJoins);

        require_once BASE_PATH . '/app/models/gtfsTripResolver.php';
    }

    /**
     * API /api/gtfs-bnr
     * Ritorna i bus attualmente in servizio (±30 min dall'orario corrente).
     * GET params opzionali: time (HH:MM), day (monday..sunday)
     */
    function gtfsBusesRunningNow() {
        header('Content-Type: application/json');

        $db = $this->getDb();

        // Orario e giorno: default = ora del server
        $currentTime = $_GET['time'] ?? date('H:i');
        $dayParam = $_GET['day'] ?? strtolower(date('l'));

        $allowedDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        $dayIndex = array_search($dayParam, $allowedDays);
        if ($dayIndex === false) {
            echo json_encode(['error' => 'Invalid day']);
            return;
        }
        $yesterday = $allowedDays[($dayIndex + 6) % 7];

        try {
            $todayDate = (new DateTime("this $dayParam", new DateTimeZone('Europe/Rome')))->format('Ymd');
            $yesterdayDate = (new DateTime("this $yesterday", new DateTimeZone('Europe/Rome')))->format('Ymd');
        } catch (Exception $e) {
            $todayDate = date('Ymd');
            $yesterdayDate = date('Ymd', strtotime('yesterday'));
        }

        $timeParts = explode(':', $currentTime);
        $searchSec = (((int) ($timeParts[0] ?? 0) * 3600) + ((int) ($timeParts[1] ?? 0) * 60)) % 86400;
        // Filtra in SQL la finestra di ±30 minuti, includendo il passaggio
        // della mezzanotte e gli orari GTFS oltre le 24:00. L'indice
        // (stop_id, arrival_time) limita la scansione alle corse vicine all'ora
        // richiesta, invece di caricare tutte le corse del giorno in PHP.
        $timeWindows = [];
        for ($offset = -86400; $offset <= 86400; $offset += 86400) {
            $from = max(0, $searchSec - 1800 + $offset);
            $to = $searchSec + 1800 + $offset;
            if ($to < 0) continue;
            $formatGtfsTime = static function (int $seconds): string {
                $hours = intdiv($seconds, 3600);
                $minutes = intdiv($seconds % 3600, 60);
                return sprintf('%02d:%02d:00', $hours, $minutes);
            };
            $timeWindows[] = [$formatGtfsTime($from), $formatGtfsTime($to)];
        }
        $timePredicate = '(' . implode(' OR ', array_fill(0, count($timeWindows), 'st.arrival_time BETWEEN ? AND ?')) . ')';
        $timeParams = array_merge(...$timeWindows);

        // Query: bus di oggi + bus notturni di ieri (arrival_time >= 24:00:00)
        $sql = "SELECT r.route_short_name, r.route_id, t.trip_headsign, st.arrival_time, t.trip_id, 'today' as source
                FROM stops s
                STRAIGHT_JOIN stop_times st FORCE INDEX (idx_stop_times_stop_arrival)
                    ON s.stop_id = st.stop_id AND $timePredicate
                STRAIGHT_JOIN trips t ON st.trip_id = t.trip_id
                STRAIGHT_JOIN routes r ON t.route_id = r.route_id
                LEFT JOIN calendar c ON t.service_id = c.service_id
                WHERE (
                    (
                        c.service_id IS NOT NULL
                        AND c.{$dayParam} = 1
                        AND ? BETWEEN c.start_date AND c.end_date
                        AND NOT EXISTS (
                            SELECT 1 FROM calendar_dates cd_ex
                            WHERE cd_ex.service_id = t.service_id
                            AND cd_ex.date = ?
                            AND cd_ex.exception_type = 2
                        )
                    )
                    OR EXISTS (
                        SELECT 1 FROM calendar_dates cd_in
                        WHERE cd_in.service_id = t.service_id
                        AND cd_in.date = ?
                        AND cd_in.exception_type = 1
                    )
                )
                UNION ALL
                SELECT r.route_short_name, r.route_id, t.trip_headsign, st.arrival_time, t.trip_id, 'yesterday' as source
                FROM stops s
                STRAIGHT_JOIN stop_times st FORCE INDEX (idx_stop_times_stop_arrival)
                    ON s.stop_id = st.stop_id AND $timePredicate
                STRAIGHT_JOIN trips t ON t.trip_id = st.trip_id
                STRAIGHT_JOIN routes r ON t.route_id = r.route_id
                LEFT JOIN calendar c ON t.service_id = c.service_id
                WHERE (
                    (
                        c.service_id IS NOT NULL
                        AND c.{$yesterday} = 1
                        AND ? BETWEEN c.start_date AND c.end_date
                        AND NOT EXISTS (
                            SELECT 1 FROM calendar_dates cd_ex
                            WHERE cd_ex.service_id = t.service_id
                            AND cd_ex.date = ?
                            AND cd_ex.exception_type = 2
                        )
                    )
                    OR EXISTS (
                        SELECT 1 FROM calendar_dates cd_in
                        WHERE cd_in.service_id = t.service_id
                        AND cd_in.date = ?
                        AND cd_in.exception_type = 1
                    )
                ) AND st.arrival_time >= '24:00:00'
                ORDER BY arrival_time ASC";

        $allTrips = $db->query($sql, [
            ...$timeParams, $todayDate, $todayDate, $todayDate,
            ...$timeParams, $yesterdayDate, $yesterdayDate, $yesterdayDate
        ]);

        // Filtro: solo trip entro ±30 min dall'orario richiesto
        $range = 1800; // 30 minuti

        $seen = []; // trip_id già visti (deduplicazione)
        $results = [];

        foreach ($allTrips as $trip) {
            if (isset($seen[$trip['trip_id']]))
                continue;

            $tParts = explode(':', $trip['arrival_time']);
            $tripSec = ($tParts[0] * 3600) + ($tParts[1] * 60);

            $diff = abs($tripSec - $searchSec);
            if ($diff > 43200)
                $diff = 86400 - $diff;

            if ($diff <= $range) {
                $trip['diff_min'] = round(($tripSec - $searchSec) / 60);

                if ($trip['source'] == 'yesterday' && $searchSec < 3600) {
                    $trip['diff_min'] = round(($tripSec - 86400 - $searchSec) / 60);
                }

                $seen[$trip['trip_id']] = true;
                $results[] = $trip;
            }
        }

        usort($results, fn($a, $b) => $a['diff_min'] <=> $b['diff_min']);

        echo json_encode([
            'time' => $currentTime,
            'day' => $dayParam,
            'count' => count($results),
            'buses' => $results
        ]);
    }

    /**
     * API /api/bus-position
     * Dato un tripId, ritorna le fermate ordinate con coordinate e orari.
     * GET params: tripId (required)
     */
    function busPosition() {
        header('Content-Type: application/json');

        $tripId = $_GET['tripId'] ?? null;
        if (!$tripId) {
            header('HTTP/1.1 400 Bad Request');
            echo json_encode(['error' => 'Missing tripId parameter']);
            return;
        }

        $db = $this->getDb();

        // 1. Get stops for the trip
        $sqlStops = "SELECT s.stop_id, s.stop_name, s.stop_lat, s.stop_lon,
                    st.arrival_time, st.departure_time, st.stop_sequence, s.data_url
                FROM stop_times st
                JOIN stops s ON st.stop_id = s.stop_id
                WHERE st.trip_id = ?
                ORDER BY st.stop_sequence ASC";

        $stops = $db->query($sqlStops, [$tripId]);

        if (empty($stops)) {
            echo json_encode(['error' => 'No stops found for this trip']);
            return;
        }

        // 2. Get the shape for this trip
        $sqlShapeId = "SELECT shape_id FROM trips WHERE trip_id = ? LIMIT 1";
        $tripInfo = $db->query($sqlShapeId, [$tripId]);

        $shapePoints = [];
        if (!empty($tripInfo) && !empty($tripInfo[0]['shape_id'])) {
            $shapeId = $tripInfo[0]['shape_id'];
            $sqlShape = "SELECT lat, lng, sequence, dist_traveled
                         FROM shapes_refined
                         WHERE shape_id = ?
                         ORDER BY sequence ASC";
            $shapePoints = $db->query($sqlShape, [$shapeId]);
        }

        echo json_encode([
            'stops' => $stops,
            'shape' => $shapePoints
        ]);
    }

    function gtfsStops() {
        $db = $this->getDb();
        require_once BASE_PATH . '/app/models/gtfsStops.php';
    }

    function gtfsPassages() {
        header('Content-Type: application/json');
        header('Cache-Control: public, max-age=10, stale-while-revalidate=20');
        $db = $this->getDb();
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        $stop = trim((string)($_GET['stop'] ?? ''));
        $bucket = (int)floor(time() / 10);
        $payload = ResponseCache::remember('gtfs-passages|' . $stop . '|' . $bucket, 12, function () use ($db) {
            ob_start();
            require BASE_PATH . '/app/models/gtfsPassages.php';
            $json = (string)ob_get_clean();
            $decoded = json_decode($json, true);
            return is_array($decoded) ? $decoded : [];
        });
        echo json_encode($payload, JSON_INVALID_UTF8_SUBSTITUTE);
    }

    // The local fallback uses the same fresh predictions as the Web Push worker.
    function waterAlerts() {
        require_once BASE_PATH . '/app/services/PushAlerts.php';
        require_once BASE_PATH . '/app/services/GtfsRealtime.php';
        require_once BASE_PATH . '/app/services/ResponseCache.php';
        header('Content-Type: application/json');
        header('Cache-Control: no-store');
        $names = PushAlerts::pierNames();
        $feed = ResponseCache::remember('journey-navigation', 15, fn() => GtfsRealtime::read('updates', 'navigation'));
        $index = PushAlerts::index($feed, $names, time());
        $passages = [];
        foreach ($index as $id => $rows) {
            foreach ($rows as $row) {
                if ($row['eta'] < 0) continue;
                $passages[$id][] = ['line'=>$row['line'], 'destination'=>$row['dest'],
                    'time'=>(string)ceil($row['eta']/60), 'delay'=>$row['delay'], 'real'=>true];
            }
        }
        echo json_encode(['piers'=>array_keys($names), 'available'=>(bool)$index, 'passages'=>$passages]);
    }

    // Use the same stop IDs as the GTFS-RT notification worker.
    function alertRoutes() {
        header('Content-Type: application/json');
        $id = $_GET['stop'] ?? '';
        if (!is_string($id) || !preg_match('/^\d{1,9}(?:-\d{1,9}){0,15}$/D', $id)) {
            http_response_code(400);
            echo '[]';
            return;
        }
        require_once BASE_PATH . '/app/services/PushAlerts.php';
        $water = isset(PushAlerts::pierNames()[explode('-', $id)[0]]);
        $dir = BASE_PATH . '/data/gtfs/cache' . ($water ? '/navigation' : '');
        $read = static fn($file) => is_file($file) ? json_decode(file_get_contents($file), true) ?: [] : [];
        $index = $read($dir.'/stop_routes_index.json');
        $stops = $read($dir.'/stops.json');
        $platforms = array_flip(explode('-', $id));
        $routeIds = [];
        foreach ($platforms as $platform => $_) {
            foreach ($index[$platform] ?? [] as $route) $routeIds[$route] = true;
        }
        $options = [];
        foreach ($routeIds as $route => $_) {
            $line = explode('_', (string)$route)[0];
            $file = $dir.'/routes/route_'.preg_replace('/[^a-zA-Z0-9_-]/', '_', $route).'.json';
            foreach ($read($file) as $trip) {
                if (!$trip) continue;
                $dest = $stops[end($trip)['stop_id']]['name'] ?? '';
                if (!$dest || isset($options[$line][$dest])) continue;
                foreach ($trip as $i => $point) {
                    if (!isset($platforms[$point['stop_id']], $trip[$i+1])) continue;
                    $options[$line][$dest] = ['line'=>$line, 'dest'=>$dest,
                        'next'=>$stops[$trip[$i+1]['stop_id']]['name'] ?? ''];
                    break;
                }
            }
        }
        header('Cache-Control: public, max-age=900');
        ksort($options, SORT_NATURAL);
        echo json_encode(array_merge([], ...array_values(array_map('array_values', $options))), JSON_INVALID_UTF8_SUBSTITUTE);
    }

    function stopLines() {
        require_once BASE_PATH . '/app/services/RoutePlanner.php';

        $stopId = $_GET['stop'] ?? '';
        $time = $_GET['time'] ?? date('H:i:s');

        if (strlen($time) == 5) {
            $time .= ':00';
        }

        if (empty($stopId)) {
            header('Content-Type: application/json');
            echo json_encode(['success' => false, 'error' => 'Parametro stop mancante']);
            return;
        }

        try {
            $planner = new RoutePlanner();
            $lines = $planner->getLinesForStop($stopId, $time);

            header('Content-Type: application/json');
            echo json_encode([
                'success' => true,
                'stop_id' => $stopId,
                'lines' => $lines
            ]);
        } catch (\Exception $e) {
            Logger::log('EXCEPTION', $e->getMessage(), $e->getFile(), $e->getLine(), $e->getTraceAsString());
            header('Content-Type: application/json');
            echo json_encode(['success' => false, 'error' => 'Errore durante il recupero delle linee']);
        }
    }

    /**
     * Whitelist del nome colonna giorno (per evitare SQL injection nel nome
     * colonna, dato che non può essere parametrizzato).
     * @return string|null Il nome colonna valido oppure null.
     */
    private function dayColumn($day) {
        $allowedDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        $day = strtolower((string) $day);
        return in_array($day, $allowedDays, true) ? $day : null;
    }

    private function lineService(): ?string {
        $service = strtolower(trim((string) ($_GET['service'] ?? 'automobilistico')));
        return in_array($service, ['automobilistico', 'navigation'], true) ? $service : null;
    }

    private function lineDate(): string {
        return preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date'] ?? '') ? $_GET['date'] : date('Y-m-d');
    }

    function lineCatalog() {
        header('Content-Type: application/json');
        $service = $this->lineService();
        if ($service === null) { echo json_encode(['success'=>false, 'error'=>'Servizio non valido']); return; }
        $date = $this->lineDate();
        try {
            if ($service === 'navigation') {
                require_once BASE_PATH . '/app/services/LineScheduleProvider.php';
                $provider = new LineScheduleProvider();
                echo json_encode(['success'=>true, 'service'=>$service, 'updated_at'=>$provider->updatedAt(), 'lines'=>$provider->catalog(($_GET['all'] ?? '') === '1' ? null : $date)]);
                return;
            }
            $db = $this->getDb(); $dateDb = str_replace('-', '', $date); $day = strtolower(date('l', strtotime($date)));
            $sql = "SELECT r.route_short_name AS line, MAX(r.route_long_name) AS name,
                           COUNT(DISTINCT t.trip_id) AS trips_count,
                           COUNT(DISTINCT CONCAT(COALESCE(t.shape_id,''),'|',COALESCE(t.trip_headsign,''))) AS variants_count
                    FROM routes r JOIN trips t ON t.route_id=r.route_id
                    WHERE ((t.service_id IN (SELECT service_id FROM calendar WHERE {$day}=1 AND start_date<=? AND end_date>=?))
                       OR t.service_id IN (SELECT service_id FROM calendar_dates WHERE date=? AND exception_type=1))
                      AND t.service_id NOT IN (SELECT service_id FROM calendar_dates WHERE date=? AND exception_type=2)
                    GROUP BY r.route_short_name ORDER BY r.route_short_name";
            if (($_GET['all'] ?? '') === '1') {
                $sql = "SELECT r.route_short_name AS line, MAX(r.route_long_name) AS name,
                    COUNT(DISTINCT t.trip_id) AS trips_count,
                    COUNT(DISTINCT CONCAT(COALESCE(t.shape_id,''),'|',COALESCE(t.trip_headsign,''))) AS variants_count
                    FROM routes r JOIN trips t ON t.route_id=r.route_id
                    GROUP BY r.route_short_name ORDER BY r.route_short_name";
            }
            $lines = array_map(fn($r)=>['line'=>$r['line'], 'name'=>$r['name'] ?? '', 'variants_count'=>(int)$r['variants_count'], 'trips_count'=>(int)$r['trips_count']], $db->query($sql, ($_GET['all'] ?? '') === '1' ? [] : [$dateDb,$dateDb,$dateDb,$dateDb]));
            $mtime = @filemtime(BASE_PATH . '/data/gtfs/routes.txt');
            echo json_encode(['success'=>true, 'service'=>$service, 'updated_at'=>$mtime ? date(DATE_ATOM,$mtime) : null, 'lines'=>$lines]);
        } catch (Throwable $e) {
            error_log('lineCatalog automobilistico: ' . $e->getMessage());
            // Gli orari programmati possono essere temporaneamente irraggiungibili:
            // il client deve poter mostrare uno stato feed non disponibile senza
            // trattare la pagina come un errore HTTP non gestibile.
            echo json_encode(['success'=>true, 'service'=>$service, 'updated_at'=>null, 'feed_available'=>false, 'lines'=>[], 'error'=>'Feed automobilistico non disponibile']);
        }
    }

    /**
     * Restituisce gli id (route_id) di tutte le rotte con quel route_short_name.
     */
    private function routeIdsForShortName(DatabaseConnector $db, $shortName) {
        $rows = $db->query("SELECT route_id FROM routes WHERE route_short_name = ?", [$shortName]);
        return array_map(fn($r) => $r['route_id'], $rows);
    }

    /**
     * API /api/line-variants
     * Dato un route_short_name (param: line) ritorna le varianti di percorso
     * raggruppate per (shape_id, trip_headsign). Per ogni variante: un trip
     * rappresentativo (quello con più fermate), numero di corse e l'elenco
     * ordinato delle fermate.
     */
    function lineVariants() {
        header('Content-Type: application/json');

        $service = $this->lineService();
        if ($service === null) { echo json_encode(['success'=>false, 'error'=>'Servizio non valido']); return; }
        if ($service === 'navigation') {
            require_once BASE_PATH . '/app/services/LineScheduleProvider.php';
            $line = trim($_GET['line'] ?? '');
            if ($line === '') { echo json_encode(['success'=>false,'error'=>'Parametro line mancante']); return; }
            $provider = new LineScheduleProvider(); $variants = $provider->variants($line, ($_GET['all'] ?? '') === '1' ? null : $this->lineDate());
            echo json_encode(['success'=>true,'service'=>$service,'line'=>$line,'updated_at'=>$provider->updatedAt(),'variants'=>$variants]); return;
        }

        $line = trim($_GET['line'] ?? '');
        $day = $this->dayColumn($_GET['day'] ?? date('l'));
        $date = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date'] ?? '')
            ? str_replace('-', '', $_GET['date'])
            : date('Ymd');
        if ($line === '') {
            echo json_encode(['success' => false, 'error' => 'Parametro line mancante']);
            return;
        }
        if ($day === null) {
            echo json_encode(['success' => false, 'error' => 'Giorno non valido']);
            return;
        }

        $db = $this->getDb();
        $routeIds = $this->routeIdsForShortName($db, $line);
        if (empty($routeIds)) {
            echo json_encode(['success' => false, 'error' => 'Linea non trovata']);
            return;
        }

        $placeholders = implode(',', array_fill(0, count($routeIds), '?'));

        // Un record per trip con shape, capolinea e numero di fermate.
        $sql = "SELECT t.trip_id, t.shape_id, t.trip_headsign, t.direction_id,
                       COUNT(st.stop_id) AS nstops
                FROM trips t
                JOIN stop_times st ON st.trip_id = t.trip_id
                WHERE t.route_id IN ($placeholders)
                  AND (
                      t.service_id IN (
                          SELECT c.service_id FROM calendar c
                          WHERE c.{$day} = 1 AND c.start_date <= ? AND c.end_date >= ?
                      )
                      OR t.service_id IN (
                          SELECT cd.service_id FROM calendar_dates cd
                          WHERE cd.date = ? AND cd.exception_type = 1
                      )
                  )
                  AND t.service_id NOT IN (
                      SELECT cd.service_id FROM calendar_dates cd
                      WHERE cd.date = ? AND cd.exception_type = 2
                  )
                GROUP BY t.trip_id, t.shape_id, t.trip_headsign, t.direction_id";
        if (($_GET['all'] ?? '') === '1') {
            $sql = "SELECT t.trip_id, t.shape_id, t.trip_headsign, t.direction_id, COUNT(st.stop_id) AS nstops
                FROM trips t JOIN stop_times st ON st.trip_id=t.trip_id
                WHERE t.route_id IN ($placeholders)
                GROUP BY t.trip_id, t.shape_id, t.trip_headsign, t.direction_id";
        }
        $trips = $db->query($sql, ($_GET['all'] ?? '') === '1' ? $routeIds : array_merge($routeIds, [$date, $date, $date, $date]));

        // Raggruppa per (shape_id + headsign): scegli il trip con più fermate
        // come rappresentativo e conta quante corse appartengono alla variante.
        $variants = [];
        foreach ($trips as $t) {
            $key = ($t['shape_id'] ?? '') . '|' . ($t['trip_headsign'] ?? '');
            if (!isset($variants[$key])) {
                $variants[$key] = [
                    'shape_id'      => $t['shape_id'],
                    'headsign'      => $t['trip_headsign'],
                    'direction_id'  => $t['direction_id'],
                    'trip_id'       => $t['trip_id'],
                    'stops_count'   => (int) $t['nstops'],
                    'trips_count'   => 0,
                ];
            }
            $variants[$key]['trips_count']++;
            if ((int) $t['nstops'] > $variants[$key]['stops_count']) {
                $variants[$key]['stops_count'] = (int) $t['nstops'];
                $variants[$key]['trip_id'] = $t['trip_id'];
            }
        }

        // Aggiungi l'elenco fermate del trip rappresentativo per ogni variante.
        $result = [];
        foreach ($variants as $v) {
            $stops = $db->query(
                "SELECT s.stop_id AS id, s.stop_name AS name, s.stop_lat AS lat, s.stop_lon AS lng,
                        st.stop_sequence AS seq, st.departure_time AS time
                 FROM stop_times st
                 JOIN stops s ON st.stop_id = s.stop_id
                 WHERE st.trip_id = ?
                 ORDER BY st.stop_sequence ASC",
                [$v['trip_id']]
            );
            $v['stops'] = $stops;
            $v['origin'] = $stops[0]['name'] ?? null;
            $v['terminus'] = end($stops)['name'] ?? null;
            $result[] = $v;
        }

        // Ordina per numero di corse (le varianti più frequenti per prime).
        usort($result, fn($a, $b) => $b['trips_count'] <=> $a['trips_count']);

        echo json_encode([
            'success'  => true,
            'service'  => 'automobilistico',
            'line'     => $line,
            'variants' => $result,
        ]);
    }

    /**
     * API /api/line-trips
     * Restituisce le corse attive per una linea e una coppia di fermate.
     * Le fermate sono identificate dai rispettivi stop_id GTFS: il controllo
     * sulla sequenza impedisce di proporre corse nella direzione sbagliata.
     */
    function lineTrips() {
        header('Content-Type: application/json');

        $service = $this->lineService();
        if ($service !== 'automobilistico') {
            echo json_encode(['success' => false, 'error' => 'Questo selettore supporta il servizio automobilistico']);
            return;
        }

        $line = trim((string)($_GET['line'] ?? ''));
        $origin = trim((string)($_GET['origin'] ?? ''));
        $destination = trim((string)($_GET['destination'] ?? ''));
        $date = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date'] ?? '')
            ? str_replace('-', '', $_GET['date'])
            : date('Ymd');
        $day = $this->dayColumn($_GET['day'] ?? strtolower(date('l')));

        if ($line === '' || $origin === '' || $destination === '') {
            echo json_encode(['success' => false, 'error' => 'Parametri line/origin/destination mancanti']);
            return;
        }
        if ($origin === $destination) {
            echo json_encode(['success' => false, 'error' => 'Partenza e destinazione devono essere diverse']);
            return;
        }
        if ($day === null) {
            echo json_encode(['success' => false, 'error' => 'Giorno non valido']);
            return;
        }

        try {
            $db = $this->getDb();
            $routeIds = $this->routeIdsForShortName($db, $line);
            if (empty($routeIds)) {
                echo json_encode(['success' => false, 'error' => 'Linea non trovata']);
                return;
            }

            $routePh = implode(',', array_fill(0, count($routeIds), '?'));
            $sql = "SELECT DISTINCT
                        t.trip_id,
                        t.trip_headsign AS headsign,
                        t.shape_id,
                        origin_st.departure_time AS departure_time,
                        destination_st.arrival_time AS arrival_time
                    FROM trips t
                    JOIN stop_times origin_st ON origin_st.trip_id = t.trip_id
                    JOIN stop_times destination_st ON destination_st.trip_id = t.trip_id
                    WHERE t.route_id IN ($routePh)
                      AND origin_st.stop_id = ?
                      AND destination_st.stop_id = ?
                      AND origin_st.stop_sequence < destination_st.stop_sequence
                      AND (
                          t.service_id IN (
                              SELECT c.service_id FROM calendar c
                              WHERE c.{$day} = 1 AND c.start_date <= ? AND c.end_date >= ?
                          )
                          OR t.service_id IN (
                              SELECT cd.service_id FROM calendar_dates cd
                              WHERE cd.date = ? AND cd.exception_type = 1
                          )
                      )
                      AND t.service_id NOT IN (
                          SELECT cd.service_id FROM calendar_dates cd
                          WHERE cd.date = ? AND cd.exception_type = 2
                      )
                    ORDER BY origin_st.departure_time ASC, t.trip_id ASC";
            $rows = $db->query($sql, array_merge($routeIds, [$origin, $destination, $date, $date, $date, $date]));

            $trips = array_map(static function ($row) {
                return [
                    'trip_id' => $row['trip_id'],
                    'headsign' => $row['headsign'] ?? '',
                    'shape_id' => $row['shape_id'] ?? null,
                    'departure_time' => substr((string)($row['departure_time'] ?? ''), 0, 5),
                    'arrival_time' => substr((string)($row['arrival_time'] ?? ''), 0, 5),
                ];
            }, $rows);

            echo json_encode([
                'success' => true,
                'service' => $service,
                'line' => $line,
                'origin' => $origin,
                'destination' => $destination,
                'date' => substr($date, 0, 4) . '-' . substr($date, 4, 2) . '-' . substr($date, 6, 2),
                'trips' => $trips,
            ], JSON_INVALID_UTF8_SUBSTITUTE);
        } catch (Throwable $e) {
            Logger::log('EXCEPTION', 'lineTrips: ' . $e->getMessage(), __FILE__, __LINE__, $e->getTraceAsString());
            http_response_code(500);
            echo json_encode(['success' => false, 'error' => 'Impossibile caricare le corse della tratta']);
        }
    }

    /**
     * API /api/line-schedule
     * Per le varianti indicate (param: trips = trip_id rappresentativi) ritorna,
     * per ogni fermata, TUTTI gli orari del giorno (param: day) della linea
     * (param: line) a quella fermata.
     */
    function lineSchedule() {
        header('Content-Type: application/json');

        $service = $this->lineService();
        if ($service === null) { echo json_encode(['success'=>false, 'error'=>'Servizio non valido']); return; }
        if ($service === 'navigation') {
            require_once BASE_PATH . '/app/services/LineScheduleProvider.php';
            $line = trim($_GET['line'] ?? '');
            $ids = array_values(array_filter(array_map('trim', explode(',', (string)($_GET['trips'] ?? '')))));
            if ($line === '' || !$ids) { echo json_encode(['success'=>false,'error'=>'Parametri line/trips mancanti']); return; }
            $provider = new LineScheduleProvider(); $result = $provider->schedule($line, $ids, ($_GET['all'] ?? '') === '1' ? null : $this->lineDate());
            echo json_encode(array_merge(['success'=>true,'service'=>$service,'line'=>$line,'updated_at'=>$provider->updatedAt()], $result)); return;
        }

        $line   = trim($_GET['line'] ?? '');
        $representativeIds = array_values(array_unique(array_filter(array_map(
            'trim',
            explode(',', (string) ($_GET['trips'] ?? ($_GET['trip'] ?? '')))
        ), fn($id) => $id !== '')));
        $day    = $this->dayColumn($_GET['day'] ?? date('l'));
        $date = preg_match('/^\d{4}-\d{2}-\d{2}$/', $_GET['date'] ?? '')
            ? str_replace('-', '', $_GET['date'])
            : date('Ymd');

        if ($line === '' || empty($representativeIds)) {
            echo json_encode(['success' => false, 'error' => 'Parametri line/trips mancanti']);
            return;
        }
        if ($day === null) {
            echo json_encode(['success' => false, 'error' => 'Giorno non valido']);
            return;
        }

        $db = $this->getDb();
        $routeIds = $this->routeIdsForShortName($db, $line);
        if (empty($routeIds)) {
            echo json_encode(['success' => false, 'error' => 'Linea non trovata']);
            return;
        }

        // Varianti = coppie (shape_id, trip_headsign) dei trip rappresentativi.
        $repPh = implode(',', array_fill(0, count($representativeIds), '?'));
        $repInfo = $db->query(
            "SELECT trip_id, shape_id, trip_headsign FROM trips WHERE trip_id IN ($repPh)",
            $representativeIds
        );
        if (empty($repInfo)) {
            echo json_encode(['success' => false, 'error' => 'Variante non trovata']);
            return;
        }
        $headsign = $repInfo[0]['trip_headsign'];

        // Costruisce una sequenza unificata partendo dal percorso più lungo.
        $stopsByRepresentative = [];
        foreach ($representativeIds as $representativeId) {
            $variantStops = $db->query(
                "SELECT st.stop_sequence AS seq, s.stop_id AS id, s.stop_name AS name
             FROM stop_times st
             JOIN stops s ON st.stop_id = s.stop_id
             WHERE st.trip_id = ?
             ORDER BY st.stop_sequence ASC",
                [$representativeId]
            );
            if (!empty($variantStops)) $stopsByRepresentative[] = $variantStops;
        }
        usort($stopsByRepresentative, fn($a, $b) => count($b) <=> count($a));
        $stops = $stopsByRepresentative[0] ?? [];
        if (empty($stops)) {
            echo json_encode(['success' => false, 'error' => 'Variante senza fermate']);
            return;
        }

        $normalizeStopName = function ($name) {
            $name = trim((string) $name);
            return function_exists('mb_strtolower')
                ? mb_strtolower($name, 'UTF-8')
                : strtolower($name);
        };
        $stopKey = fn($s) => $normalizeStopName($s['name']);

        // Alcuni trip GTFS contengono la stessa fermata due volte consecutive
        // con stop_id diversi (es. Maerne FS). In tabella deve comparire una
        // sola riga, dato che nome e orario di passaggio coincidono.
        $dedupeConsecutiveStops = function ($items) use ($stopKey) {
            $result = [];
            $previousKey = null;
            foreach ($items as $item) {
                $key = $stopKey($item);
                if ($key === $previousKey) continue;
                $result[] = $item;
                $previousKey = $key;
            }
            return $result;
        };
        $stops = $dedupeConsecutiveStops($stops);

        foreach (array_slice($stopsByRepresentative, 1) as $variantStops) {
            $variantStops = $dedupeConsecutiveStops($variantStops);
            $pending = [];
            foreach ($variantStops as $stop) {
                $keys = array_map($stopKey, $stops);
                $matchIndex = array_search($stopKey($stop), $keys, true);
                if ($matchIndex === false) {
                    $pending[] = $stop;
                    continue;
                }
                if (!empty($pending)) {
                    array_splice($stops, $matchIndex, 0, $pending);
                    $pending = [];
                }
            }
            if (!empty($pending)) $stops = array_merge($stops, $pending);
        }

        $routePh = implode(',', array_fill(0, count($routeIds), '?'));

        // Tutte le corse delle varianti del giro nel giorno.
        $variantClauses = [];
        $variantParams = [];
        foreach ($repInfo as $representative) {
            $variantClauses[] = '(t.shape_id = ? AND t.trip_headsign = ?)';
            $variantParams[] = $representative['shape_id'];
            $variantParams[] = $representative['trip_headsign'];
        }
        $tripsSql = "SELECT DISTINCT t.trip_id
                     FROM trips t
                     WHERE t.route_id IN ($routePh)
                       AND (" . implode(' OR ', $variantClauses) . ")
                       AND (
                           t.service_id IN (
                               SELECT c.service_id FROM calendar c
                               WHERE c.{$day} = 1 AND c.start_date <= ? AND c.end_date >= ?
                           )
                           OR t.service_id IN (
                               SELECT cd.service_id FROM calendar_dates cd
                               WHERE cd.date = ? AND cd.exception_type = 1
                           )
                       )
                       AND t.service_id NOT IN (
                           SELECT cd.service_id FROM calendar_dates cd
                           WHERE cd.date = ? AND cd.exception_type = 2
                       )";
        $params = array_merge($routeIds, $variantParams, [$date, $date, $date, $date]);
        if (($_GET['all'] ?? '') === '1') {
            $tripsSql = "SELECT DISTINCT t.trip_id FROM trips t WHERE t.route_id IN ($routePh)
                AND (" . implode(' OR ', $variantClauses) . ")";
            $params = array_merge($routeIds, $variantParams);
        }
        $tripRows = $db->query($tripsSql, $params);
        $tripIds = array_map(fn($r) => $r['trip_id'], $tripRows);

        $calendars = [];
        if (!empty($tripIds) && ($_GET['all'] ?? '') === '1') {
            require_once BASE_PATH . '/app/services/LineScheduleProvider.php';
            $ph = implode(',', array_fill(0, count($tripIds), '?'));
            $rows = $db->query("SELECT c.*, t.trip_id, t.service_id FROM trips t LEFT JOIN calendar c ON c.service_id=t.service_id WHERE t.trip_id IN ($ph)", $tripIds);
            $exceptions = $db->query("SELECT cd.* FROM calendar_dates cd WHERE cd.service_id IN (SELECT service_id FROM trips WHERE trip_id IN ($ph)) ORDER BY cd.date", $tripIds);
            foreach ($rows as $row) {
                $calendars[$row['trip_id']] = LineScheduleProvider::describeCalendar($row, array_values(array_filter($exceptions, fn($e) => $e['service_id'] === $row['service_id'])));
            }
        }
        $runs = [];
        if (!empty($tripIds)) {
            $tripPh = implode(',', array_fill(0, count($tripIds), '?'));
            // Orari di ogni corsa a ogni fermata (allineati per stop_sequence).
            $stRows = $db->query(
                "SELECT st.trip_id, s.stop_name, st.departure_time
                 FROM stop_times st
                 JOIN stops s ON s.stop_id = st.stop_id
                 WHERE st.trip_id IN ($tripPh)
                 ORDER BY st.trip_id, st.stop_sequence ASC",
                $tripIds
            );

            $rowIndexByName = [];
            foreach ($stops as $i => $stop) $rowIndexByName[$stopKey($stop)] = $i;

            // Allinea le corse alle righe tramite il nome fermata: le estensioni
            // corte lasciano vuote le righe Venezia e usano MESTRE CENTRO B3.
            $byTrip = [];
            foreach ($stRows as $r) {
                $key = $normalizeStopName($r['stop_name']);
                if (!isset($rowIndexByName[$key])) continue;
                $byTrip[$r['trip_id']][$rowIndexByName[$key]] = substr($r['departure_time'], 0, 5);
            }

            foreach ($byTrip as $tid => $timesByRow) {
                $times = [];
                for ($i = 0; $i < count($stops); $i++) {
                    $times[] = $timesByRow[$i] ?? null;
                }
                // Orario di partenza = primo tempo non nullo (per ordinare le colonne).
                $start = '99:99';
                foreach ($times as $t) {
                    if ($t !== null) { $start = $t; break; }
                }
                $runs[] = ['trip_id' => $tid, 'start' => $start, 'times' => $times, 'calendar' => $calendars[$tid] ?? ''];
            }

            // Ordina le colonne per orario di partenza.
            usort($runs, fn($a, $b) => strcmp($a['start'], $b['start']));
        }

        // Le varianti merged possono non essere attive nel giorno selezionato.
        // Non mostrare fermate appartenenti solo a varianti senza alcuna corsa,
        // altrimenti la tabella contiene intere righe di punti.
        if (!empty($runs)) {
            $activeRows = [];
            for ($i = 0; $i < count($stops); $i++) {
                foreach ($runs as $run) {
                    if (($run['times'][$i] ?? null) !== null) {
                        $activeRows[] = $i;
                        break;
                    }
                }
            }

            $stops = array_values(array_map(fn($i) => $stops[$i], $activeRows));
            foreach ($runs as &$run) {
                $run['times'] = array_values(array_map(fn($i) => $run['times'][$i] ?? null, $activeRows));
            }
            unset($run);
        }

        $stopsOut = array_map(fn($s) => ['id' => $s['id'], 'name' => $s['name']], $stops);

        echo json_encode([
            'success'  => true,
            'service'  => 'automobilistico',
            'line'     => $line,
            'day'      => $day,
            'headsign' => $headsign,
            'stops'    => $stopsOut,
            'runs'     => $runs,
        ]);
    }

    /**
     * API /api/stop-upcoming
     * Dato uno stop_id (param: stop), un giorno (param: day) e un'ora
     * (param: time HH:MM), ritorna tutti i bus (qualsiasi linea) previsti a
     * quella fermata entro la prossima ora.
     */
    function stopUpcoming() {
        header('Content-Type: application/json');

        $stopId = $_GET['stop'] ?? '';
        $time   = $_GET['time'] ?? date('H:i');
        $day    = $this->dayColumn($_GET['day'] ?? date('l'));

        if ($stopId === '') {
            echo json_encode(['success' => false, 'error' => 'Parametro stop mancante']);
            return;
        }
        if ($day === null) {
            echo json_encode(['success' => false, 'error' => 'Giorno non valido']);
            return;
        }

        $db = $this->getDb();

        $allowedDays = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
        $yesterday = $allowedDays[(array_search($day, $allowedDays) + 6) % 7];

        // Bus di oggi a questa fermata + notturni di ieri (arrival >= 24:00:00).
        $sql = "SELECT r.route_short_name, r.route_id, t.trip_headsign, st.departure_time, t.trip_id, 'today' AS source
                FROM stop_times st
                JOIN trips t ON st.trip_id = t.trip_id
                JOIN routes r ON t.route_id = r.route_id
                JOIN calendar c ON t.service_id = c.service_id
                WHERE st.stop_id = ? AND c.{$day} = 1
                UNION ALL
                SELECT r.route_short_name, r.route_id, t.trip_headsign, st.departure_time, t.trip_id, 'yesterday' AS source
                FROM stop_times st
                JOIN trips t ON st.trip_id = t.trip_id
                JOIN routes r ON t.route_id = r.route_id
                JOIN calendar c ON t.service_id = c.service_id
                WHERE st.stop_id = ? AND c.{$yesterday} = 1 AND st.departure_time >= '24:00:00'";
        $rows = $db->query($sql, [$stopId, $stopId]);

        $timeParts = explode(':', $time);
        $searchSec = ((int) $timeParts[0] * 3600) + ((int) ($timeParts[1] ?? 0) * 60);
        $window = 3600; // prossima ora

        $seen = [];
        $results = [];
        foreach ($rows as $row) {
            if (isset($seen[$row['trip_id']])) continue;

            $tp = explode(':', $row['departure_time']);
            $tripSec = ((int) $tp[0] * 3600) + ((int) ($tp[1] ?? 0) * 60);

            $delta = $tripSec - $searchSec;
            // Notturni di ieri richiesti nelle ore piccole (es. 24:10 cercato alle 00:10).
            if ($row['source'] === 'yesterday' && $searchSec < 3600) {
                $delta = $tripSec - 86400 - $searchSec;
            }

            if ($delta >= 0 && $delta <= $window) {
                $seen[$row['trip_id']] = true;
                $results[] = [
                    'route_short_name' => $row['route_short_name'],
                    'route_id'         => $row['route_id'],
                    'trip_headsign'    => $row['trip_headsign'],
                    'trip_id'          => $row['trip_id'],
                    'time'             => substr($row['departure_time'], 0, 5),
                    'in_min'           => (int) round($delta / 60),
                ];
            }
        }

        usort($results, fn($a, $b) => $a['in_min'] <=> $b['in_min']);

        echo json_encode([
            'success' => true,
            'stop'    => $stopId,
            'day'     => $day,
            'time'    => $time,
            'count'   => count($results),
            'buses'   => $results,
        ]);
    }
    
    function deleteCookie() {
        header('Content-Type: application/json');

        $cookieName = $_GET['name'] ?? $_POST['name'] ?? null;
        $deletedCookies = [];

        // Elimina cookie PHP (server-side)
        if ($cookieName) {
            // Elimina un cookie specifico
            if (isset($_COOKIE[$cookieName])) {
                unset($_COOKIE[$cookieName]);
                setcookie($cookieName, '', time() - 3600, '/');
                setcookie($cookieName, '', time() - 3600, '/', '', true, true);
                $deletedCookies[] = $cookieName;
            }
        } else {
            // Elimina tutti i cookie PHP
            foreach ($_COOKIE as $name => $value) {
                unset($_COOKIE[$name]);
                setcookie($name, '', time() - 3600, '/');
                setcookie($name, '', time() - 3600, '/', '', true, true);
                $deletedCookies[] = $name;
            }
        }

        // Restituisce risposta JSON per eliminare cookie JS lato client
        echo json_encode([
            'success' => true,
            'deleted_php_cookies' => $deletedCookies,
            'js_instruction' => 'Esegui questo codice JS per eliminare i cookie lato client:',
            'js_code' => $cookieName
                ? "document.cookie = '{$cookieName}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;';"
                : "document.cookie.split(';').forEach(function(c) { var parts = c.split('='); document.cookie = parts[0].trim() + '=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'; });"
        ]);
    }
}
