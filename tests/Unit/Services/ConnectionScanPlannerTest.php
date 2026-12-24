<?php

if (!defined('BASE_PATH')) define('BASE_PATH', realpath(__DIR__ . '/../../../'));
require_once BASE_PATH . '/app/services/ConnectionScanPlanner.php';

const GTFS_FIXTURE_ROOT = BASE_PATH . '/tests/fixtures';

test('connection scan finds the multimodal Mestre to Pellestrina journey', function () {
    $routes = (new ConnectionScanPlanner(GTFS_FIXTURE_ROOT))->plan('162', '4609', '2026-09-02', '16:50:00');

    expect($routes)->not->toBeEmpty();
    expect($routes[0]['service'])->toBe('mixed');
    expect(array_column($routes[0]['legs'], 'mode'))->toContain('bus', 'water');

    $previousArrival = null;
    foreach ($routes[0]['legs'] as $leg) {
        if ($previousArrival !== null) expect($leg['departure_time'])->toBeGreaterThanOrEqual($previousArrival);
        expect($leg['arrival_time'])->toBeGreaterThanOrEqual($leg['departure_time']);
        $previousArrival = $leg['arrival_time'];
    }
});

test('a later landing can reach the address sooner on foot', function () {
    $routes = (new ConnectionScanPlanner(GTFS_FIXTURE_ROOT))->planWithEndpoints(
        [['id' => '162', 'service' => 'automobilistico']],
        [
            ['id' => '4609', 'service' => 'navigation', 'walk_seconds' => 600],
            ['id' => '200', 'service' => 'navigation', 'walk_seconds' => 60],
        ],
        '2026-09-02', '16:50:00'
    );
    expect($routes[0]['_dest']['id'])->toBe('200');
    expect($routes[0]['arrival_time'])->toBe('17:50:00');
});

test('connection scan honors a date without active services', function () {
    $routes = (new ConnectionScanPlanner(GTFS_FIXTURE_ROOT))->plan('162', '4609', '2027-01-15', '16:50:00');
    expect($routes)->toBeEmpty();
});

test('connection cache accepts GTFS times beyond midnight', function () {
    expect(ConnectionCacheBuilder::timeToSeconds('24:15:00'))->toBe(87300);
    expect(ConnectionCacheBuilder::timeToSeconds('not-a-time'))->toBeNull();
});

test('planWithEndpoints finds the same journey as plan and annotates candidates', function () {
    $planner = new ConnectionScanPlanner(GTFS_FIXTURE_ROOT);
    $origin = [[
        'id' => '162', 'service' => 'automobilistico', 'walk_seconds' => 0,
        'walking_time' => 0, 'distance' => 0, 'name' => 'Mestre FS',
    ]];
    $dest = [[
        'id' => '4609', 'service' => 'navigation', 'walk_seconds' => 0,
        'walking_time' => 0, 'distance' => 0, 'name' => 'Pellestrina Centro Ittico',
    ]];

    $routes = $planner->planWithEndpoints($origin, $dest, '2026-09-02', '16:40:00');

    expect($routes)->not->toBeEmpty();
    expect($routes[0]['service'])->toBe('mixed');
    expect($routes[0]['_origin']['id'])->toBe('162');
    expect($routes[0]['_dest']['id'])->toBe('4609');
});

test('planWithEndpoints pushes the journey to next day when walking misses today\'s bus', function () {
    $planner = new ConnectionScanPlanner(GTFS_FIXTURE_ROOT);
    // Il bus per "Mestre Transfer" parte alle 16:56; una camminata di
    // 600 secondi dalle 16:50 fa arrivare alla fermata alle 17:00, quindi
    // la corsa di oggi non e' piu' prendibile: resta solo quella di domani.
    $origin = [[
        'id' => '162', 'service' => 'automobilistico', 'walk_seconds' => 600,
        'walking_time' => 10, 'distance' => 800, 'name' => 'Mestre FS',
    ]];
    $dest = [[
        'id' => '4609', 'service' => 'navigation', 'walk_seconds' => 0,
        'walking_time' => 0, 'distance' => 0, 'name' => 'Pellestrina',
    ]];

    $routes = $planner->planWithEndpoints($origin, $dest, '2026-09-02', '16:50:00');

    expect($routes)->not->toBeEmpty();
    foreach ($routes as $route) {
        expect($route['day_offset'])->toBe(1);
    }
});

test('planWithEndpoints returns empty when a candidate id does not exist', function () {
    $planner = new ConnectionScanPlanner(GTFS_FIXTURE_ROOT);
    $origin = [[
        'id' => 'does-not-exist', 'service' => 'automobilistico', 'walk_seconds' => 0,
        'walking_time' => 0, 'distance' => 0, 'name' => 'Nowhere',
    ]];
    $dest = [[
        'id' => '4609', 'service' => 'navigation', 'walk_seconds' => 0,
        'walking_time' => 0, 'distance' => 0, 'name' => 'Pellestrina',
    ]];

    expect($planner->planWithEndpoints($origin, $dest, '2026-09-02', '16:40:00'))->toBeEmpty();
});
