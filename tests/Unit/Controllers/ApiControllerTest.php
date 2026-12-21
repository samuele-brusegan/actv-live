<?php

if (!defined('BASE_PATH'))
    define('BASE_PATH', realpath(__DIR__ . '/../../../'));
if (!defined('ENV'))
    define('ENV', [
        'DB_USER' => 'test_user',
        'DB_PASS' => 'test_pass',
        'DB_HOST' => 'localhost',
        'DB_NAME' => 'test_db'
    ]);

require_once __DIR__ . '/../../../app/controllers/ApiController.php';

test('api controller returns 400 for missing tripId in busPosition', function () {
    $controller = new ApiController();

    $_GET = []; // Clear GET params

    ob_start();
    $controller->busPosition();
    $output = ob_get_clean();

    $response = json_decode($output, true);
    expect($response)->toHaveKey('error', 'Missing tripId parameter');
});

test('api controller returns 400 for missing line in tripStops', function () {
    $controller = new ApiController();

    $_GET = [];

    ob_start();
    $controller->tripStops();
    $output = ob_get_clean();

    $response = json_decode($output, true);
    expect($response)->toHaveKey('error', 'Missing line parameter');
});

test('vehicle enrichment remaps only same-release trip ids with a matching route', function () {
    $tripsFile = BASE_PATH . '/data/gtfs/cache/trips.json';
    if (!is_file($tripsFile)) {
        $this->markTestSkipped('cache GTFS assente');
    }
    $trips = json_decode((string) file_get_contents($tripsFile), true);
    $tid = null;
    foreach (array_keys($trips) as $id) {
        if (preg_match('/_(\d+_\d+)$/', (string) $id)) { $tid = (string) $id; break; }
    }
    expect($tid)->not->toBeNull();
    $routeId = (string) ($trips[$tid]['route_id'] ?? '');
    $otherRoute = null;
    foreach ($trips as $t) {
        $r = (string) ($t['route_id'] ?? '');
        if ($r !== '' && $r !== $routeId) { $otherRoute = $r; break; }
    }
    $prefixed = preg_replace('/^AUT_ACTV/', 'AUT_LLACTV', $tid);
    if ($prefixed === $tid) $prefixed = 'X_' . $tid;
    $crossRelease = preg_replace('/_\d+(_\d+)$/', '_999$1', $tid);
    $pos = ['lat' => 45.4, 'lon' => 12.2];
    $vehicles = [
        ['trip_id' => $prefixed, 'route_id' => $routeId, 'vehicle_position' => $pos],
        ['trip_id' => $prefixed, 'route_id' => $otherRoute, 'vehicle_position' => $pos],
        ['trip_id' => $crossRelease, 'route_id' => $routeId, 'vehicle_position' => $pos],
    ];

    $method = new ReflectionMethod(ApiController::class, 'enrichRealtimeVehicleTrips');
    $method->setAccessible(true);
    $out = $method->invoke(new ApiController(), $vehicles, 'automobilistico');

    expect($out[0]['trip_id'])->toBe($tid)
        ->and($out[0]['trip_id_rt'])->toBe($prefixed)
        ->and($out[1]['trip_id'])->toBe($prefixed)
        ->and($out[1]['trip_id_rt'] ?? null)->toBeNull()
        ->and($out[2]['trip_id'])->toBe($crossRelease);
});
