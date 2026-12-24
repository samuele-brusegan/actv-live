<?php

if (!defined('BASE_PATH')) define('BASE_PATH', realpath(__DIR__ . '/../../../'));

require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';

test('publication keeps the current feed until the replacement covers today', function () {
    $fixture = BASE_PATH . '/tests/fixtures/gtfs/navigation';
    GtfsUpdateManager::checkCalendar($fixture, '20260101');
    GtfsUpdateManager::checkCalendar($fixture, '20261231');
    expect(fn() => GtfsUpdateManager::checkCalendar($fixture, '20251231'))->toThrow(RuntimeException::class);
    expect(fn() => GtfsUpdateManager::checkCalendar($fixture, '20270101'))->toThrow(RuntimeException::class);
});

test('tripRelease estrae la release da trip_id automobilistici e navigazione', function () {
    expect(GtfsUpdateManager::tripRelease('AUT_ACTV_801_8140'))->toBe('801')
        ->and(GtfsUpdateManager::tripRelease('AUT_LL_794_46533'))->toBe('794')
        ->and(GtfsUpdateManager::tripRelease('NAV_ACTV_656_86'))->toBe('656')
        ->and(GtfsUpdateManager::tripRelease(''))->toBeNull()
        ->and(GtfsUpdateManager::tripRelease(null))->toBeNull()
        ->and(GtfsUpdateManager::tripRelease('SENZA_RELEASE'))->toBeNull();
});

test('expectedNextChange ritorna null con meno di tre cambi osservati', function () {
    expect(GtfsUpdateManager::expectedNextChange([]))->toBeNull()
        ->and(GtfsUpdateManager::expectedNextChange([1700000000]))->toBeNull()
        ->and(GtfsUpdateManager::expectedNextChange([1700000000, 1700604800]))->toBeNull();
});

test('expectedNextChange proietta il prossimo cambio quando i cambi sono settimanali', function () {
    $day = 86400;
    $times = [100 * $day, 107 * $day, 114 * $day, 121 * $day];
    expect(GtfsUpdateManager::expectedNextChange($times))->toBe(128 * $day);
    // Duplicati e ordine sparso non cambiano il risultato.
    expect(GtfsUpdateManager::expectedNextChange([114 * $day, 100 * $day, 100 * $day, 121 * $day, 107 * $day]))
        ->toBe(128 * $day);
});

test('expectedNextChange ritorna null se i cambi non sono periodici', function () {
    $day = 86400;
    expect(GtfsUpdateManager::expectedNextChange([100 * $day, 107 * $day, 130 * $day]))->toBeNull()
        ->and(GtfsUpdateManager::expectedNextChange([100 * $day, 101 * $day, 102 * $day]))->toBeNull();
});
