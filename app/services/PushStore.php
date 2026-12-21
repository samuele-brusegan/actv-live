<?php
declare(strict_types=1);

final class PushStore
{
    public function __construct(public readonly string $dir) {}

    public function ready(): bool
    {
        return is_file("$this->dir/heartbeat") && filemtime("$this->dir/heartbeat") >= time() - 180;
    }

    public function keys(): array
    {
        return json_decode(file_get_contents("$this->dir/vapid.json"), true, 8, JSON_THROW_ON_ERROR);
    }

    public function write(string $name, array $data): void
    {
        $json = json_encode($data, JSON_THROW_ON_ERROR);
        $tmp = tempnam($this->dir, 'tmp');
        if (!$tmp || file_put_contents($tmp, $json) !== strlen($json) || !rename($tmp, "$this->dir/$name")) {
            throw new RuntimeException('Push storage unavailable');
        }
    }

    public function locked(callable $fn): mixed
    {
        $file = fopen("$this->dir/store.lock", 'c');
        if (!$file || !flock($file, LOCK_EX)) throw new RuntimeException('Push lock unavailable');
        try { return $fn(); } finally { fclose($file); }
    }

    public function save(array $input): void
    {
        $sub = $input['subscription'] ?? [];
        $endpoint = $sub['endpoint'] ?? '';
        $auth = $sub['keys']['auth'] ?? '';
        $key = $sub['keys']['p256dh'] ?? '';
        // Only browser push providers. No arbitrary hosts, ports or redirects.
        if (!is_string($endpoint) || strlen($endpoint) > 2048 ||
            !preg_match('~^https://(?:fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)?push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/[a-zA-Z0-9_:./?=&%+-]+$~D', $endpoint) ||
            !is_string($auth) || !preg_match('/^[\w-]{22}$/D', $auth) ||
            !is_string($key) || !preg_match('/^B[\w-]{86}$/D', $key)) {
            throw new InvalidArgumentException();
        }
        $items = $input['stops'] ?? null;
        $threshold = $input['threshold'] ?? null;
        if (!is_array($items) || count($items) > 30 || !in_array($threshold, [3,5,10,15], true)) {
            throw new InvalidArgumentException();
        }
        $stops = $filters = [];
        foreach ($items as $item) {
            $id = $item['id'] ?? '';
            $name = $item['name'] ?? '';
            if (!is_string($id) || !preg_match('/^\d{1,9}(?:-\d{1,9}){0,15}$/D', $id)
                || !is_string($name) || strlen($name) > 240) throw new InvalidArgumentException();
            $stops[$id] = $name;
            if (isset($item['routes'])) {
                if (!is_array($item['routes']) || count($item['routes']) > 50) throw new InvalidArgumentException();
                $filters[$id] = [];
                foreach ($item['routes'] as $route) {
                    $line = $route['line'] ?? null;
                    $dest = $route['dest'] ?? null;
                    if (!is_string($line) || !$line || strlen($line) > 40 ||
                        !is_string($dest) || !$dest || strlen($dest) > 240) throw new InvalidArgumentException();
                    $filters[$id][] = ['line'=>$line, 'dest'=>$dest];
                }
            }
        }
        $prefs = $input['preferences'] ?? [];
        if (!is_array($prefs)) throw new InvalidArgumentException();
        $prefs = array_intersect_key($prefs, array_flip(['arrival','passed','days','from','to','lines','direction']));
        $prefs += ['arrival'=>0, 'passed'=>true, 'days'=>range(1,7), 'from'=>'00:00', 'to'=>'00:00', 'lines'=>'', 'direction'=>''];
        if (!in_array($prefs['arrival'], [0,5,10,15], true) || !is_bool($prefs['passed'])
            || !is_array($prefs['days']) || !$prefs['days'] || count($prefs['days']) > 7
            || !is_string($prefs['lines']) || strlen($prefs['lines']) > 320
            || !is_string($prefs['direction']) || strlen($prefs['direction']) > 240) throw new InvalidArgumentException();
        foreach ($prefs['days'] as $day) {
            if (!is_int($day) || $day < 1 || $day > 7) throw new InvalidArgumentException();
        }
        foreach ([$prefs['from'], $prefs['to']] as $time) {
            if (!is_string($time) || !preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/D', $time)) throw new InvalidArgumentException();
        }
        $ride = $input['ride'] ?? null;
        if ($ride !== null) {
            if (!is_array($ride) || !is_string($ride['trip'] ?? null) || !preg_match('/^[a-zA-Z0-9._-]{1,100}$/D', $ride['trip'])
                || !is_string($ride['stop'] ?? null) || !preg_match('/^\d{1,9}$/D', $ride['stop'])
                || !is_int($ride['sequence'] ?? null) || $ride['sequence'] < 0
                || !is_string($ride['name'] ?? null) || strlen($ride['name']) > 240
                || !in_array($ride['lead'] ?? null, [1,2], true)
                || !is_int($ride['expires'] ?? null) || $ride['expires'] > time() + 15000) throw new InvalidArgumentException();
            $ride = array_intersect_key($ride, array_flip(['trip','stop','sequence','name','lead','expires']));
            if ($ride['expires'] <= time()) $ride = null;
        }
        $name = 'sub-' . hash('sha256', $endpoint) . '.json';
        $this->locked(function () use ($name, $stops, $filters, $threshold, $prefs, $ride, $input, $endpoint, $auth, $key) {
            $path = "$this->dir/$name";
            $old = is_file($path) ? json_decode(file_get_contents($path), true) : null;
            if ($old && !hash_equals($old['subscription']['keys']['auth'], $auth)) throw new InvalidArgumentException();
            if (!$stops && !$ride) {
                if ($old) unlink($path);
                return;
            }
            if (!$old && count(glob("$this->dir/sub-*.json")) >= 2000) throw new RuntimeException('Limit reached');
            foreach ($stops as $id => $_) {
                if (($filters[$id] ?? null) !== ($old['filters'][$id] ?? null)) unset($old['state'][$id]['near']);
            }
            $this->write($name, [
                'subscription' => ['endpoint' => $endpoint, 'keys' => ['auth' => $auth, 'p256dh' => $key], 'contentEncoding' => 'aes128gcm'],
                'stops' => $stops, 'filters' => $filters, 'ride' => $ride, 'threshold' => $threshold, 'preferences' => $prefs,
                'lang' => ($input['lang'] ?? '') === 'en' ? 'en' : 'it',
                'state' => array_intersect_key($old['state'] ?? [], $stops + ($ride ? ['ride' => true] : [])),
                'version' => bin2hex(random_bytes(12)),
            ]);
        });
    }
}
