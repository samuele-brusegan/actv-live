<?php

require_once dirname(__DIR__) . '/app/bootstrap.php';
require_once BASE_PATH . '/app/services/GtfsUpdateManager.php';

$result = (new GtfsUpdateManager())->tick();
$flags = array_keys(array_filter(['feed_change' => $result['feed_change'], 'scheduled' => $result['scheduled']]));
echo $result['started']
    ? 'GTFS update started' . ($flags ? ' (' . implode(', ', $flags) . ')' : '') . ".\n"
    : "No GTFS update due.\n";
