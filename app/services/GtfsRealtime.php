<?php

/** Minimal GTFS-RT protobuf decoder for ACTV vehicle positions and trip updates. */
class GtfsRealtime
{
    private const MAX_POSITION_AGE = 120;
    private const URLS = [
        'navigation' => ['vehicles' => 'https://tpl.actv.it/nav/GTFSRT/vehiclePositions', 'updates' => 'https://tpl.actv.it/nav/GTFSRT/tripUpdates'],
        'automobilistico' => ['vehicles' => 'https://tpl.actv.it/aut/GTFSRT/vehiclePositions', 'updates' => 'https://tpl.actv.it/aut/GTFSRT/tripUpdates'],
    ];

    public static function read(string $kind, string $service = 'navigation'): array
    {
        $cacheDir = BASE_PATH . '/data/gtfs/realtime/' . $service;
        if (!is_dir($cacheDir)) @mkdir($cacheDir, 0775, true);
        $cacheFile = $cacheDir . '/' . $kind . '.json';
        try {
            $raw = self::download(self::URLS[$service][$kind]);
            $decoded = $kind === 'vehicles' ? self::vehicles($raw, $service) : self::updates($raw, $service);
            // La cache è opzionale: il feed live deve funzionare anche quando
            // il volume è read-only o appartiene a un altro utente.
            @file_put_contents($cacheFile, json_encode(['updated_at' => date(DATE_ATOM), 'data' => $decoded], JSON_PRETTY_PRINT), LOCK_EX);
            return $kind === 'vehicles' ? self::freshVehicles($decoded) : $decoded;
        } catch (Throwable $e) {
            $cached = is_file($cacheFile) ? json_decode((string)file_get_contents($cacheFile), true) : null;
            $updated = strtotime((string)($cached['updated_at'] ?? ''));
            if (!$updated || time() - $updated > self::MAX_POSITION_AGE) return [];
            $data = is_array($cached['data'] ?? null) ? $cached['data'] : [];
            return $kind === 'vehicles' ? self::freshVehicles($data) : $data;
        }
    }

    /**
     * Ultima copia decodificata del feed, anche se datata: usata come
     * fallback quando il feed e' irraggiungibile o pubblica solo
     * posizioni obsolete. I veicoli restituiti sono marcati `stale`.
     */
    public static function lastKnown(string $kind, string $service = 'navigation', int $maxAge = 900): array
    {
        $cacheFile = BASE_PATH . '/data/gtfs/realtime/' . $service . '/' . $kind . '.json';
        $cached = is_file($cacheFile) ? json_decode((string) file_get_contents($cacheFile), true) : null;
        $updated = strtotime((string) ($cached['updated_at'] ?? ''));
        if (!$updated || time() - $updated > $maxAge) return [];
        $data = is_array($cached['data'] ?? null) ? $cached['data'] : [];
        if ($kind === 'vehicles') {
            // Posizioni di un feed fermo: il timestamp non viene falsificato,
            // il client decide se mostrarle comunque come ultime note.
            return array_map(static fn($vehicle) => $vehicle + ['stale' => true], $data);
        }
        return $data;
    }

    public static function freshVehicles(array $vehicles, ?int $now = null): array
    {
        $now ??= time();
        return array_values(array_filter($vehicles, static function ($vehicle) use ($now) {
            $timestamp = $vehicle['position_timestamp'] ?? null;
            return $timestamp === null || ($timestamp >= $now - self::MAX_POSITION_AGE && $timestamp <= $now + 60);
        }));
    }

    public static function decode(string $kind, string $raw, string $service = 'navigation'): array
    {
        return $kind === 'vehicles' ? self::vehicles($raw, $service) : self::updates($raw, $service);
    }

    /**
     * Scarica un feed senza usare la cache e restituisce il payload protobuf
     * insieme alla sua rappresentazione decodificata per l'inspector admin.
     */
    public static function inspect(string $kind, string $service = 'navigation'): array
    {
        if (!isset(self::URLS[$service][$kind])) {
            throw new InvalidArgumentException('Feed GTFS-RT non valido');
        }

        $raw = self::download(self::URLS[$service][$kind]);
        return [
            'service' => $service,
            'kind' => $kind,
            'url' => self::URLS[$service][$kind],
            'fetched_at' => date(DATE_ATOM),
            'bytes' => strlen($raw),
            'sha256' => hash('sha256', $raw),
            'raw_base64' => base64_encode($raw),
            'raw_hex_preview' => strtoupper(implode(' ', str_split(bin2hex(substr($raw, 0, 256)), 2))),
            'decoded' => self::decode($kind, $raw, $service),
        ];
    }

    private static function download(string $url): string
    {
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_FOLLOWLOCATION => true, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_TIMEOUT => 8, CURLOPT_SSL_VERIFYPEER => true]);
        $body = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($body === false || $status >= 400 || $body === '') throw new RuntimeException('Feed GTFS-RT non raggiungibile');
        return $body;
    }

    private static function vehicles(string $raw, string $service): array
    {
        $out = [];
        $header = self::fieldMessage($raw, 1);
        $feedTimestamp = $header !== null ? self::varintField($header, 3) : null;
        foreach (self::messages(self::fieldMessages($raw, 2)) as $entity) {
            $vehicle = self::fieldMessage($entity, 4);
            if ($vehicle === null) continue;
            $trip = self::fieldMessage($vehicle, 1);
            $pos = self::fieldMessage($vehicle, 2);
            // TripDescriptor: 2=start_time, 5=route_id.
            $route = self::stringField($trip, 5);
            $tripId = self::stringField($trip, 1);
            $relationship = self::varintField($trip, 3);
            $descriptor = self::fieldMessage($vehicle, 8);
            $out[] = [
                'entity_id' => self::stringField($entity, 1),
                'vehicle_id' => $descriptor !== null ? self::stringField($descriptor, 1) : '',
                'position_timestamp' => self::varintField($vehicle, 5) ?? $feedTimestamp,
                'current_stop_sequence' => self::varintField($vehicle, 3),
                'current_status' => self::varintField($vehicle, 4),
                'service' => $service, 'trip_id' => $tripId, 'route_id' => $route,
                'route_short_name' => $route, 'status' => $relationship === 3 ? 'cancelled' : 'scheduled',
                'delay_seconds' => 0,
                'vehicle_position' => $pos ? ['lat' => self::floatField($pos, 1), 'lon' => self::floatField($pos, 2)] : null,
            ];
        }
        return $out;
    }

    private static function updates(string $raw, string $service): array
    {
        $feedTime = self::varintField(self::fieldMessage($raw, 1), 3);
        $out = [];
        foreach (self::messages(self::fieldMessages($raw, 2)) as $entity) {
            $update = self::fieldMessage($entity, 3);
            if ($update === null) continue;
            $trip = self::fieldMessage($update, 1);
            $vehicle = self::fieldMessage($update, 3);
            $relationship = self::varintField($trip, 3);
            $delay = 0;
            $delaySet = false;
            $stopUpdates = [];
            $predictions = [];
            // TripUpdate.stop_time_update = campo 2 (il campo 4 e' timestamp).
            foreach (self::fieldMessages($update, 2) as $stopUpdateField) {
                if (($stopUpdateField['wire'] ?? null) !== 2 || is_string($stopUpdateField['value'] ?? null) !== true) continue;
                $stopUpdate = $stopUpdateField['value'];
                $arrival = self::fieldMessage($stopUpdate, 2);
                $departure = self::fieldMessage($stopUpdate, 3);
                $event = $arrival ?: $departure;
                // Il ritardo della corsa resta quello del primo evento riportato.
                if (!$delaySet && $event !== null && self::varintField($event, 1) !== null) {
                    $delay = self::signedInt32(self::varintField($event, 1));
                    $delaySet = true;
                }
                $stopUpdates[] = [
                    'stop_sequence' => self::varintField($stopUpdate, 1),
                    'stop_id' => self::stringField($stopUpdate, 4),
                    'arrival' => self::stopTimeEvent($arrival),
                    'departure' => self::stopTimeEvent($departure),
                    'schedule_relationship' => self::varintField($stopUpdate, 5),
                ];
                if (self::varintField($stopUpdate, 5) === 1) continue;
                $predictionEvent = $departure ?? $arrival;
                if ($predictionEvent === null) continue;
                $predictionDelay = self::varintField($predictionEvent, 1);
                $predictions[] = [
                    'id' => self::stringField($stopUpdate, 4),
                    'sequence' => self::varintField($stopUpdate, 1),
                    'time' => self::varintField($predictionEvent, 2),
                    'delay' => $predictionDelay === null ? null : self::signedInt32($predictionDelay),
                ];
            }
            $delay = $predictions[0]['delay'] ?? self::signedInt32(self::varintField($update, 5)) ?? $delay;
            $out[] = [
                'predictions' => $predictions,
                'observed' => self::varintField($update, 4) ?? $feedTime,
                'service' => $service,
                'trip_id' => self::stringField($trip, 1),
                'route_id' => self::stringField($trip, 5),
                'route_short_name' => self::stringField($trip, 5),
                'vehicle_id' => $vehicle !== null ? self::stringField($vehicle, 1) : '',
                'status' => $relationship === 3 ? 'cancelled' : ($delay > 0 ? 'delayed' : 'scheduled'),
                'delay_seconds' => $delay,
                'stop_time_updates' => $stopUpdates,
                'vehicle_position' => null
            ];
        }
        return $out;
    }

    private static function stopTimeEvent(?string $event): ?array
    {
        if ($event === null) return null;
        return [
            'delay' => self::signedInt32(self::varintField($event, 1)),
            'time' => self::varintField($event, 2),
            'uncertainty' => self::varintField($event, 3),
        ];
    }

    private static function messages(array $fields): array { return array_values(array_filter(array_map(fn($f) => $f['wire'] === 2 ? $f['value'] : null, $fields), 'is_string')); }
    private static function fieldMessages(string $data, int $wanted): array { return self::fields($data, $wanted); }
    private static function fieldMessage(string $data, int $wanted): ?string { foreach (self::fields($data, $wanted) as $f) if ($f['wire'] === 2) return $f['value']; return null; }
    private static function stringField(?string $data, int $wanted): string { if ($data === null) return ''; foreach (self::fields($data, $wanted) as $f) if ($f['wire'] === 2) return $f['value']; return ''; }
    private static function varintField(?string $data, int $wanted): ?int { if ($data === null) return null; foreach (self::fields($data, $wanted) as $f) if ($f['wire'] === 0) return (int)$f['value']; return null; }
    private static function floatField(string $data, int $wanted): ?float { foreach (self::fields($data, $wanted) as $f) if ($f['wire'] === 5) return unpack('g', $f['value'])[1]; return null; }
    private static function fields(string $data, ?int $wanted = null): array
    {
        $i = 0; $len = strlen($data); $out = [];
        while ($i < $len) {
            $key = 0; $shift = 0; do { if ($i >= $len) break 2; $b = ord($data[$i++]); $key |= ($b & 127) << $shift; $shift += 7; } while ($b & 128);
            $number = $key >> 3; $wire = $key & 7; if ($wanted !== null && $number !== $wanted) { /* still consume */ }
            if ($wire === 0) { $v = 0; $shift = 0; do { $b = ord($data[$i++]); $v |= ($b & 127) << $shift; $shift += 7; } while ($b & 128); $value = $v; }
            elseif ($wire === 2) { $n = self::readVarint($data, $i); $value = substr($data, $i, $n); $i += $n; }
            elseif ($wire === 5) { $value = substr($data, $i, 4); $i += 4; }
            elseif ($wire === 1) { $value = substr($data, $i, 8); $i += 8; }
            else break;
            if ($wanted === null || $number === $wanted) $out[] = ['wire' => $wire, 'value' => $value];
        }
        return $out;
    }
    private static function readVarint(string $data, int &$i): int { $v = 0; $shift = 0; $len = strlen($data); do { if ($i >= $len) return 0; $b = ord($data[$i++]); $v |= ($b & 127) << $shift; $shift += 7; } while ($b & 128); return $v; }
    private static function signedInt32(?int $value): int { if ($value === null) return 0; return $value > 2147483647 ? $value - 4294967296 : $value; }
}
