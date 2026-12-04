<?php

/**
 * Delay Intelligence — fase 0: campiona i trip updates GTFS-RT dei due
 * servizi e persiste le osservazioni per-stop in rt_observations.
 * Pensato per cron ogni 60-90 s, come scripts/gtfs_update_tick.php.
 */

require_once dirname(__DIR__) . '/app/bootstrap.php';
require_once BASE_PATH . '/app/services/GtfsRealtime.php';
require_once BASE_PATH . '/app/models/databaseConnector.php';

const RT_OBS_RETENTION_DAYS = 90;

$db = databaseConnector::getInstance();
$db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME']);

$db->query("CREATE TABLE IF NOT EXISTS rt_observations (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    service VARCHAR(20) NOT NULL,
    trip_id VARCHAR(64) NOT NULL,
    route_id VARCHAR(64) NULL,
    stop_id VARCHAR(64) NULL,
    stop_sequence INT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'active',
    delay_seconds INT NOT NULL DEFAULT 0,
    event_ts BIGINT NULL,
    collected_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_rt_route_stop (route_id, stop_id, collected_at),
    INDEX idx_rt_collected (collected_at),
    INDEX idx_rt_trip (trip_id, collected_at)
)");

$inserted = 0;
foreach (['automobilistico', 'navigation'] as $service) {
    try {
        $observations = GtfsRealtime::collectStopObservations($service);
    } catch (Throwable $e) {
        fwrite(STDERR, "rt_collector: download failed for $service: {$e->getMessage()}\n");
        continue;
    }
    foreach ($observations as $o) {
        $db->query(
            'INSERT INTO rt_observations (service, trip_id, route_id, stop_id, stop_sequence, status, delay_seconds, event_ts) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [
                $o['service'], $o['trip_id'], $o['route_id'],
                $o['stop_id'] !== '' ? $o['stop_id'] : null,
                $o['stop_sequence'], $o['status'], $o['delay_seconds'], $o['event_ts'],
            ]
        );
        $inserted++;
    }
}

$db->query('DELETE FROM rt_observations WHERE collected_at < DATE_SUB(NOW(), INTERVAL ' . RT_OBS_RETENTION_DAYS . ' DAY)');

echo "rt_collector: {$inserted} observations stored.\n";
