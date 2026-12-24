<?php
declare(strict_types=1);

final class PushAlerts
{
    public static function pierNames(): array
    {
        $path = GTFS_DATA_ROOT . '/gtfs/cache/navigation/stops.json';
        $stops = is_file($path) ? json_decode(file_get_contents($path), true) : [];
        return array_column($stops ?: [], 'name', 'id');
    }

    /** Index the feed once, even when many users follow the same stop. */
    public static function index(array $updates, array $names, int $now): array
    {
        $index = [];
        foreach ($updates as $trip) {
            $stops = $trip['predictions'] ?? [];
            if (!$stops || $trip['status'] === 'cancelled' || !$trip['trip_id']
                || abs($now - ($trip['observed'] ?? 0)) > 150) continue;
            $water = ($trip['service'] ?? '') === 'navigation';
            $terminal = array_key_last($stops);
            $dest = $names[$stops[$terminal]['id']] ?? '';
            if ($water && (!$dest || empty($trip['route_id']))) continue;
            $remaining = 0;
            foreach ($stops as $position => $stop) {
                if (!$stop['id'] || !$stop['time']) continue;
                // Terminal arrivals cannot be boarded. ACTV also uses AUT_ trip IDs on water.
                if ($water && (!isset($names[$stop['id']]) || $position === $terminal)) continue;
                $eta = $stop['time'] - $now;
                if ($eta >= 0) $remaining++;
                if ($eta < -90 || $eta > 1800) continue;
                $id = $trip['trip_id'] . '-' . $stop['sequence'];
                $index[$stop['id']][$id] = [
                    'remaining' => $remaining, 'trip' => $trip['trip_id'], 'sequence' => $stop['sequence'],
                    'eta' => $eta, 'delay' => (int)floor(($stop['delay'] ?? 0) / 60),
                    'line' => explode('_', $trip['route_id'])[0], 'dest' => $dest,
                ];
            }
        }
        return $index;
    }

    private static function active(array $prefs, int $now): bool
    {
        $date = (new DateTimeImmutable('@' . $now))->setTimezone(new DateTimeZone('Europe/Rome'));
        $day = (int)$date->format('N');
        $time = $date->format('H:i');
        $from = $prefs['from'] ?? '00:00';
        $to = $prefs['to'] ?? '00:00';
        if ($from > $to && $time < $to) $day = $day === 1 ? 7 : $day - 1;
        return in_array($day, $prefs['days'] ?? range(1,7), true) && ($from === $to ||
            ($from < $to ? $time >= $from && $time < $to : $time >= $from || $time < $to));
    }

    /** Return new messages and the history to commit after delivery. */
    public static function plan(array $user, array $index, int $now, array $piers = [], array $boats = []): array
    {
        $messages = $state = [];
        $en = $user['lang'] === 'en';
        $ride = $user['ride'] ?? null;
        if ($ride && $ride['expires'] > $now) {
            $token = $ride['trip'] . ':' . $ride['sequence'] . ':' . $ride['expires'];
            $state['ride'] = $user['state']['ride'] ?? null;
            foreach ($index[$ride['stop']] ?? [] as $row) {
                if ($state['ride'] === $token || $row['sequence'] !== $ride['sequence']
                    || $row['eta'] <= 0 || $row['remaining'] > $ride['lead']) continue;
                // ACTV changes the feed version in the middle of the trip ID.
                $normalize = static fn($id) => preg_replace('/^AUT_ACTV_\d+_/', 'AUT_ACTV_', $id);
                if ($normalize($ride['trip']) !== $normalize($row['trip'])) continue;
                $state['ride'] = $token;
                $messages[] = [
                    'title' => $en ? 'Get ready to get off' : 'Preparati a scendere',
                    'body' => $row['line'] . ' · ' . $ride['name'], 'tag' => 'trip-alight',
                    'url' => '/trip-details?tripId=' . rawurlencode($ride['trip']) . '&stopId=' . $ride['stop'],
                ];
            }
        }
        $prefs = $user['preferences'] ?? [];
        if (!self::active($prefs, $now)) {
            foreach ($user['stops'] as $id => $name) {
                $state[$id] = ['near' => [], 'sent' => $user['state'][$id]['sent'] ?? []];
            }
            return [$messages, $state];
        }
        $lines = array_filter(array_map('trim', explode(',', strtoupper($prefs['lines'] ?? ''))), 'strlen');
        $lead = ($prefs['arrival'] ?? 0) * 60;
        foreach ($user['stops'] as $id => $name) {
            $old = $user['state'][$id] ?? [];
            $sent = array_filter($old['sent'] ?? [], fn($at) => $at > $now - 7200);
            $near = $rows = [];
            $platforms = explode('-', (string)$id);
            $water = isset($piers[$platforms[0]]);
            $source = $water ? $boats : $index;
            if (!$source) {
                // A missing feed is not evidence that a vehicle departed.
                $state[$id] = ['near'=>[], 'sent'=>$sent];
                continue;
            }
            foreach ($platforms as $platform) $rows += $source[$platform] ?? [];
            $url = '/aut/stops/stop?' . http_build_query(['id' => $id, 'name' => $name]);
            foreach ($rows as $run => $row) {
                if (isset($user['filters'][$id])) {
                    $routes = $user['filters'][$id];
                    if ($routes && !in_array(['line'=>$row['line'], 'dest'=>$row['dest']], $routes, true)) continue;
                } else {
                    if ($lines && !in_array(strtoupper($row['line']), $lines, true)) continue;
                    if (mb_stripos($row['dest'], $prefs['direction'] ?? '') === false) continue;
                }
                $label = ($water ? ($en ? 'Waterbus ' : 'Vaporetto ') : '') . $row['line'] . ($row['dest'] ? ' → ' . $row['dest'] : '');
                if ($row['eta'] >= 0 && $row['eta'] <= 90) $near[$run] = $label;
                if ($row['eta'] > 0 && $row['eta'] <= $lead && !isset($sent["a-$run"])) {
                    $sent["a-$run"] = $now;
                    $minutes = (int)ceil($row['eta'] / 60);
                    $messages[] = [
                        'title' => $label, 'body' => $name . ($en ? ' · in ' : ' · tra ') . $minutes . ' min',
                        'tag' => "arrival-$id-$run", 'url' => $url,
                    ];
                }
                if ($row['eta'] < 0 || $row['delay'] < $user['threshold'] || isset($sent["d-$run"])) continue;
                $sent["d-$run"] = $now;
                $messages[] = [
                    'title' => $label, 'body' => $name . ' · ' . ($en ? 'Delay' : 'Ritardo') . " {$row['delay']} min",
                    'tag' => "delay-$id-$run", 'url' => $url,
                ];
            }
            if (($prefs['passed'] ?? true) && $now - ($old['time'] ?? 0) <= 150) {
                foreach ($old['near'] ?? [] as $run => $label) {
                    if (isset($sent["p-$run"]) || (isset($rows[$run]) && $rows[$run]['eta'] >= 0)) continue;
                    $sent["p-$run"] = $now;
                    $messages[] = [
                        'title' => $label, 'body' => ($en ? 'Likely departed from ' : 'Probabile passaggio a ') . $name,
                        'tag' => "passed-$id-$run", 'url' => $url,
                    ];
                }
            }
            $state[$id] = ['near' => $near, 'sent' => $sent, 'time' => $now];
        }
        return [$messages, $state];
    }
}
