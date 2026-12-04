<?php

/**
 * Delay Intelligence — fase 0: aggrega le osservazioni di ieri in
 * delay_daily_stats (route_id, stop_id, day_type, hour_band) per lo storico
 * lungo. Da cron una volta al giorno, dopo mezzanotte.
 */

require_once dirname(__DIR__) . '/app/bootstrap.php';
require_once BASE_PATH . '/app/models/databaseConnector.php';

$db = databaseConnector::getInstance();
$db->connect(ENV['DB_USER'], ENV['DB_PASS'], ENV['DB_HOST'], ENV['DB_NAME']);

$db->query("CREATE TABLE IF NOT EXISTS delay_daily_stats (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    stat_date DATE NOT NULL,
    day_type VARCHAR(10) NOT NULL,
    hour_band TINYINT NOT NULL,
    service VARCHAR(20) NOT NULL,
    route_id VARCHAR(64) NOT NULL,
    stop_id VARCHAR(64) NULL,
    median_delay_s INT NOT NULL,
    p90_delay_s INT NOT NULL,
    mean_delay_s INT NOT NULL,
    samples INT NOT NULL,
    UNIQUE KEY uq_dds (stat_date, hour_band, service, route_id, stop_id),
    INDEX idx_dds_route_stop (route_id, stop_id)
)");

$targetDate = (new DateTime('yesterday', new DateTimeZone('Europe/Rome')))->format('Y-m-d');
$dayOfWeek = (int)(new DateTime($targetDate))->format('N');
$dayType = $dayOfWeek >= 6 ? 'weekend' : 'weekday';

// Raggruppa per fascia oraria dell'evento schedulato (event_ts); se manca,
// usa l'ora di campionamento. Mediana/p90 con GROUP_CONCAT ordinato.
$db->query('SET SESSION group_concat_max_len = 1000000');
$rows = $db->query(
    "SELECT service, route_id, stop_id,
            HOUR(FROM_UNIXTIME(COALESCE(event_ts, UNIX_TIMESTAMP(collected_at)))) AS hour_band,
            GROUP_CONCAT(delay_seconds ORDER BY delay_seconds SEPARATOR ',') AS delays
     FROM rt_observations
     WHERE status <> 'cancelled' AND DATE(collected_at) = ?
     GROUP BY service, route_id, stop_id, hour_band",
    [$targetDate]
);

$stored = 0;
foreach ($rows as $r) {
    $delays = array_map('intval', explode(',', (string)$r['delays']));
    sort($delays);
    $n = count($delays);
    if ($n === 0) continue;
    $median = $delays[intdiv($n - 1, 2)];
    $p90 = $delays[(int)ceil(0.9 * $n) - 1];
    $mean = (int)round(array_sum($delays) / $n);
    $db->query(
        'INSERT INTO delay_daily_stats (stat_date, day_type, hour_band, service, route_id, stop_id, median_delay_s, p90_delay_s, mean_delay_s, samples)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE median_delay_s = VALUES(median_delay_s), p90_delay_s = VALUES(p90_delay_s), mean_delay_s = VALUES(mean_delay_s), samples = VALUES(samples)',
        [$targetDate, $dayType, $r['hour_band'], $r['service'], $r['route_id'], $r['stop_id'], $median, $p90, $mean, $n]
    );
    $stored++;
}

echo "rt_aggregate_daily: {$stored} stats rows for {$targetDate} ({$dayType}).\n";
