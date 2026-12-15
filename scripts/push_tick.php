<?php
declare(strict_types=1);

use Minishlink\WebPush\Subscription;
use Minishlink\WebPush\VAPID;
use Minishlink\WebPush\WebPush;

if (PHP_SAPI !== 'cli') exit(1);
require dirname(__DIR__) . '/app/bootstrap.php';
require BASE_PATH . '/vendor/autoload.php';
require BASE_PATH . '/app/services/PushStore.php';
require BASE_PATH . '/app/services/PushAlerts.php';
require BASE_PATH . '/app/services/GtfsRealtime.php';

umask(0077);
$store = new PushStore(BASE_PATH . '/data/web-push');
if (!is_dir($store->dir) && !mkdir($store->dir, 0700, true)) exit(1);
$lock = fopen("$store->dir/tick.lock", 'c');
if (!$lock) exit(1);
if (!flock($lock, LOCK_EX | LOCK_NB)) exit;
try {
    if (!is_file("$store->dir/vapid.json")) $store->write('vapid.json', VAPID::createVapidKeys());
    $keys = $store->keys();
    $keys['subject'] = (ENV['PUSH_SUBJECT'] ?? '') ?: 'https://bussola.brusegan.it';
    $files = glob("$store->dir/sub-*.json");
    $check = in_array('--check', $argv, true);
    if (!$files && !$check) {
        touch("$store->dir/heartbeat");
        exit;
    }
    $push = new WebPush(['VAPID' => $keys], ['TTL' => 100, 'urgency' => 'high'], 6, ['allow_redirects' => false]);
    $piers = PushAlerts::pierNames();
    $names = array_column(json_decode((string)@file_get_contents(BASE_PATH.'/data/gtfs/cache/stops.json'), true) ?: [], 'name', 'id');
    if (!$names) {
        try {
            $db = databaseConnector::getInstance();
            if ($db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME'])) {
                $names = array_column($db->query('SELECT stop_id, stop_name FROM stops'), 'stop_name', 'stop_id');
            }
        } catch (Throwable $e) { error_log('Bussola push: bus stop names unavailable'); }
    }
    $feed = GtfsRealtime::read('updates', 'automobilistico');
    $waterFeed = GtfsRealtime::read('updates', 'navigation');
    $now = time();
    $index = PushAlerts::index($feed, $names, $now);
    $boats = PushAlerts::index($waterFeed, $piers, $now);
    if (!$index && !$boats) throw new RuntimeException('no fresh predictions');
    if ($check) {
        echo count($feed) . ' bus trips, ' . count($index) . ' stops, ' . count($waterFeed) . ' water trips, ' . count($boats) . ' piers, ' . count($files) . " subscriptions\n";
        exit;
    }
    foreach ($files as $path) {
        $user = json_decode((string)@file_get_contents($path), true);
        if (!$user) continue;
        if (($user['ride']['expires'] ?? 0) <= $now) $user['ride'] = null;
        [$messages, $state] = PushAlerts::plan($user, $index, $now, $piers, $boats);
        $expired = false;
        foreach ($messages as $message) {
            if (!is_file($path)) continue 2;
            try {
                $report = $push->sendOneNotification(Subscription::create($user['subscription']), json_encode($message, JSON_THROW_ON_ERROR));
                if ($report->isSubscriptionExpired()) { $expired = true; break; }
                if (!$report->isSuccess()) { error_log('Bussola push delivery failed'); continue 2; }
            } catch (Throwable $e) {
                error_log('Bussola push delivery error: ' . get_class($e));
                continue 2;
            }
        }
        $store->locked(function () use ($store, $path, $user, $expired, $state) {
            $latest = json_decode((string)@file_get_contents($path), true);
            if (($latest['version'] ?? null) !== $user['version']) return;
            if ($expired || (!$user['stops'] && !$user['ride'])) { unlink($path); return; }
            $user['state'] = $state;
            $store->write(basename($path), $user);
        });
    }
    touch("$store->dir/heartbeat");
} catch (Throwable $e) {
    fwrite(STDERR, 'Bussola push: ' . $e->getMessage() . PHP_EOL);
    exit(1);
}
