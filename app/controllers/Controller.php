<?php

class Controller {
    function index() {
        ini_set('display_errors', 1);
        ini_set('log_errors', 1);
        ini_set('error_log', BASE_PATH . '/php_error.log');
        require_once BASE_PATH . '/app/views/home.php';
    }

    function profile() {
        require BASE_PATH . '/app/views/profile.php';
    }

    function stops() {

        require_once BASE_PATH . '/app/views/stopList.php';
    }

    function stop() {
        // $resp = file_get_contents(BASE_PATH."/app/views/4586-4587-web-aut.json");
        require_once BASE_PATH . '/app/views/stop.php';
    }

    /**
     * URL SEO-friendly per le fermate: /fermata/{slug}.
     * Lo slug corrisponde al nome della fermata (es. "Piazzale Roma" ->
     * /fermata/piazzale-roma) e raggruppa tutti gli stop_id con lo stesso nome,
     * come già fa la lista fermate. Gli URL legacy /aut/stops/stop?id=...&name=...
     * restano validi e hanno canonical verso la versione slug.
     */
    function stopBySlug(array $params = []) {
        $slug = strtolower(trim((string) ($params['slug'] ?? '')));
        $stopName = '';
        $ids = [];
        $stopsFile = GTFS_DATA_ROOT . '/gtfs/stops.txt';
        if ($slug !== '' && is_file($stopsFile)) {
            $fh = fopen($stopsFile, 'r');
            $header = $fh ? fgetcsv($fh) : false;
            if ($header) {
                $iId = array_search('stop_id', $header);
                $iName = array_search('stop_name', $header);
                while (($row = fgetcsv($fh)) !== false) {
                    $name = (string) ($row[$iName] ?? '');
                    if ($name === '' || actv_slugify($name) !== $slug) continue;
                    if ($stopName === '') $stopName = $name;
                    $id = (string) ($row[$iId] ?? '');
                    if ($id !== '' && !in_array($id, $ids, true)) $ids[] = $id;
                }
            }
            if ($fh) fclose($fh);
        }
        if ($stopName === '' && $slug !== '') {
            $cacheFile = GTFS_DATA_ROOT . '/gtfs/cache/stops.json';
            $cached = is_file($cacheFile) ? json_decode(file_get_contents($cacheFile), true) : [];
            foreach ($cached ?: [] as $stop) {
                if (actv_slugify((string) ($stop['name'] ?? '')) !== $slug) continue;
                if ($stopName === '') $stopName = (string) $stop['name'];
                $id = (string) ($stop['id'] ?? '');
                if ($id !== '' && !in_array($id, $ids, true)) $ids[] = $id;
            }
        }
        if ($stopName === '' && $slug !== '') {
            $file = GTFS_DATA_ROOT . '/gtfs/cache/navigation/stops.json';
            $piers = is_file($file) ? json_decode(file_get_contents($file), true) : [];
            foreach ($piers ?: [] as $pier) {
                if (actv_slugify($pier['name']) !== $slug) continue;
                $stopName = $pier['name'];
                $ids[] = (string)$pier['id'];
            }
        }
        if ($stopName === '') {
            http_response_code(404);
            require BASE_PATH . '/app/views/404.php';
            return;
        }
        $_GET['id'] = implode('-', $ids);
        $_GET['name'] = $stopName;
        require_once BASE_PATH . '/app/views/stop.php';
    }

    function routeFinder() {
        require_once BASE_PATH . '/app/views/routeFinder.php';
    }

    function stationSelector() {
        $picking = true;
        require BASE_PATH . '/app/views/stopList.php';
    }

    function routeResults() {
        require_once BASE_PATH . '/app/views/routeResults.php';
    }

    function routeDetails() {
        require_once BASE_PATH . '/app/views/routeDetails.php';
    }

    private function redirectView(string $path, array $fixed = []): void {
        $query = http_build_query($fixed + $_GET);
        header('Location: ' . $path . ($query ? '?' . $query : ''), true, 302);
    }







    function linesMap() {
        $this->redirectView('/live-map', ['view'=>'lines']);
    }



    function tripDetails() {
        require_once BASE_PATH . '/app/views/tripDetails.php';
    }

    function tripMap() {
        require_once BASE_PATH . '/app/views/tripMap.php';
    }

    function adminLogin() {
        $error = null;

        if ($_SERVER['REQUEST_METHOD'] === 'POST') {
            if (!AdminAuth::verifyCsrf($_POST['csrf'] ?? null)) {
                $error = 'Sessione scaduta, riprova.';
            } elseif (AdminAuth::attempt($_POST['password'] ?? '')) {
                header('Location: ' . URL_PATH . '/admin/dashboard');
                exit;
            } else {
                $error = 'Password non valida.';
            }
        }

        $csrf = AdminAuth::csrfToken();
        require_once BASE_PATH . '/app/views/admin/login.php';
    }

    function adminLogout() {
        AdminAuth::logout();
        header('Location: ' . URL_PATH . '/admin/login');
        exit;
    }

    function logs() {
        AdminAuth::requireAuth();
        if (!class_exists('databaseConnector')) {
            require_once BASE_PATH . '/app/models/databaseConnector.php';
        }
        $db = databaseConnector::getInstance();
        $db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME']);
        
        $type = $_GET['type'] ?? null;
        $query = "SELECT * FROM logs";
        $params = [];
        if ($type) {
            $query .= " WHERE type = ?";
            $params[] = $type;
        }
        $query .= " ORDER BY created_at DESC LIMIT 100";
        $logs = $db->query($query, $params);
        
        require_once BASE_PATH . '/app/views/admin/logs.php';
    }

    function adminDashboard() {
        AdminAuth::requireAuth();
        require_once BASE_PATH . '/app/views/admin/dashboard.php';
    }

    function adminDatabaseHealth() {
        AdminAuth::requireAuth();
        require_once BASE_PATH . '/app/views/admin/databaseHealth.php';
    }

    function adminGtfsUpdate() {
        AdminAuth::requireAuth();
        $csrf = AdminAuth::csrfToken();
        require_once BASE_PATH . '/app/views/admin/gtfsUpdate.php';
    }

    function adminGtfsRealtimeInspector() {
        AdminAuth::requireAuth();
        require_once BASE_PATH . '/app/views/admin/gtfsRtInspector.php';
    }



    function liveMap() {
        require_once BASE_PATH . '/app/views/liveBusMap.php';
    }

    function widget() {
        require_once BASE_PATH . '/app/views/widget.php';
    }

    function delayStats() {
        require_once BASE_PATH . '/app/views/delayStats.php';
    }

    function routes() {
        $this->redirectView('/admin/routes');
    }

    function adminRoutes() {
        AdminAuth::requireAuth();
        global $router;
        $routes = $router -> list();
        require_once BASE_PATH . '/app/views/admin/routes.php';
    }

    function lineSchedule() {
        require_once BASE_PATH . '/app/views/lineSchedule.php';
    }

    function tripFinder() {
        $this->redirectView('/line-schedule', ['view'=>'trips']);
    }
    
    function deleteCookie() {
        require_once BASE_PATH . '/app/views/deleteCookie.php';
    }

    function feedback() {
        require_once BASE_PATH . '/app/views/feedback.php';
    }

    function betaTester() {
        $playTesterUrl = trim((string) (ENV['PLAY_TESTER_URL'] ?? ''));
        $playStoreUrl = trim((string) (ENV['PLAY_STORE_URL'] ?? ''));
        require_once BASE_PATH . '/app/views/betaTester.php';
    }

    function credits() {
        require_once BASE_PATH . '/app/views/credits.php';
    }

    function homeAlt() {
        $this->redirectView('/');
    }

    private function siteBaseUrl(): string {
        if (URL_PATH !== '') {
            return URL_PATH;
        }
        $scheme = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['HTTP_X_FORWARDED_SCHEME'] ?? '') === 'https') ? 'https' : 'http';
        return $scheme . '://' . ($_SERVER['HTTP_HOST'] ?? 'localhost');
    }

    function robotsTxt() {
        header('Content-Type: text/plain; charset=utf-8');
        $base = $this->siteBaseUrl();
        echo "User-agent: *\n";
        echo "Disallow: /admin\n";
        echo "Disallow: /api\n";
        echo "Disallow: /widget\n\n";
        echo "Sitemap: {$base}/sitemap.xml\n";
    }

    function i18nJs() {
        header('Content-Type: application/javascript; charset=utf-8');
        header('Cache-Control: public, max-age=3600');
        echo 'window.ACTV_LANG = ' . json_encode(I18n::lang()) . ";\n";
        echo 'window.ACTV_T = ' . json_encode(I18n::all(), JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . ";\n";
    }

    function sitemap() {
        header('Content-Type: application/xml; charset=utf-8');
        $base = $this->siteBaseUrl();

        $urls = [
            ['loc' => '/', 'priority' => '1.0'],
            ['loc' => '/stopList', 'priority' => '0.9'],
            ['loc' => '/route-finder', 'priority' => '0.8'],
            ['loc' => '/live-map', 'priority' => '0.8'],
            ['loc' => '/line-schedule', 'priority' => '0.7'],
            ['loc' => '/delay-stats', 'priority' => '0.4'],
            ['loc' => '/feedback', 'priority' => '0.3'],
            ['loc' => '/beta', 'priority' => '0.3'],
            ['loc' => '/credits', 'priority' => '0.2'],
            ['loc' => '/privacy', 'priority' => '0.2'],
        ];

        // Una pagina /fermata/{slug} per ogni nome di fermata univoco del feed GTFS
        $stopsFile = GTFS_DATA_ROOT . '/gtfs/stops.txt';
        if (is_file($stopsFile)) {
            $lastmod = date('Y-m-d', (int) filemtime($stopsFile));
            $slugs = [];
            $fh = fopen($stopsFile, 'r');
            $header = fgetcsv($fh);
            if ($header) {
                $iName = array_search('stop_name', $header);
                while (($row = fgetcsv($fh)) !== false) {
                    $name = (string) ($row[$iName] ?? '');
                    if ($name === '') continue;
                    $slug = actv_slugify($name);
                    if ($slug !== '') $slugs[$slug] = true;
                }
            }
            fclose($fh);
            foreach (array_keys($slugs) as $slug) {
                $urls[] = [
                    'loc' => '/fermata/' . $slug,
                    'priority' => '0.6',
                    'lastmod' => $lastmod,
                ];
            }
        }

        echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
        echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";
        foreach ($urls as $u) {
            echo "  <url><loc>" . htmlspecialchars($base . $u['loc'], ENT_XML1, 'UTF-8') . '</loc>';
            if (!empty($u['lastmod'])) echo '<lastmod>' . $u['lastmod'] . '</lastmod>';
            echo "<changefreq>weekly</changefreq><priority>{$u['priority']}</priority></url>\n";
        }
        echo '</urlset>';
    }

    function adminFeedback() {
        AdminAuth::requireAuth();
        if (!class_exists('databaseConnector')) require_once BASE_PATH . '/app/models/databaseConnector.php';
        $db = databaseConnector::getInstance();
        $db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME']);
        $db->query("CREATE TABLE IF NOT EXISTS feedback (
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
            INDEX idx_feedback_status (status),
            INDEX idx_feedback_category (category),
            INDEX idx_feedback_created (created_at)
        )");
        $category = $_GET['category'] ?? '';
        $status = $_GET['status'] ?? '';
        $where = [];
        $params = [];
        if (in_array($category, ['feature', 'bug', 'improvement', 'question', 'other'], true)) { $where[] = 'category = ?'; $params[] = $category; }
        if (in_array($status, ['new', 'in_progress', 'resolved', 'archived'], true)) { $where[] = 'status = ?'; $params[] = $status; }
        $sql = 'SELECT * FROM feedback' . ($where ? ' WHERE ' . implode(' AND ', $where) : '') . ' ORDER BY created_at DESC LIMIT 250';
        $feedback = $db->query($sql, $params);
        require_once BASE_PATH . '/app/views/admin/feedback.php';
    }

    function adminBetaTesters() {
        AdminAuth::requireAuth();
        if (!class_exists('databaseConnector')) require_once BASE_PATH . '/app/models/databaseConnector.php';
        $db = databaseConnector::getInstance();
        $db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME']);
        $db->query("CREATE TABLE IF NOT EXISTS beta_testers (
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
        $testers = $db->query('SELECT * FROM beta_testers ORDER BY created_at ASC');
        if (($_GET['export'] ?? '') === 'csv') {
            header('Content-Type: text/csv; charset=utf-8');
            header('Content-Disposition: attachment; filename="beta-testers.csv"');
            echo "email,name,status,created_at\n";
            foreach ($testers as $row) {
                echo implode(',', array_map(
                    fn($v) => '"' . str_replace('"', '""', (string) $v) . '"',
                    [$row['email'], $row['name'], $row['status'], $row['created_at']]
                )) . "\n";
            }
            return;
        }
        require_once BASE_PATH . '/app/views/admin/betaTesters.php';
    }
}
