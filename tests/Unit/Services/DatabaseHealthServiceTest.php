<?php
require_once __DIR__ . '/../../../app/services/DatabaseHealthService.php';

test('planner detects stale local GTFS despite a working shared database', function () {
    $root = __DIR__ . '/../../fixtures/gtfs';
    expect(DatabaseHealthService::plannerWarnings($root, ['weekday'], '20261224'))->toBeEmpty();
    expect(DatabaseHealthService::plannerWarnings($root, ['new_release'], '20261224'))->toHaveCount(1);
    expect(DatabaseHealthService::plannerWarnings($root, ['weekday'], '20270101'))->toHaveCount(2);
});
