<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">

    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <?php
        $SEO = ['title' => t('meta.tripDetails.title'), 'desc' => t('meta.tripDetails.desc'), 'robots' => 'noindex,follow'];
        require COMMON_HTML_HEAD;
        ?>
        <link rel="stylesheet" href="https://unpkg.com/leaflet/dist/leaflet.css">
        <link rel="stylesheet" href="/css/structure/structure-tripDetails.css">
        <link rel="stylesheet" href="/css/tripDetails.css?v=<?php echo filemtime(BASE_PATH . '/public/css/tripDetails.css'); ?>">
        <script src="https://unpkg.com/leaflet/dist/leaflet.js"></script>
        <script src="/js/tour.js"></script>
        <script src="/js/notifications.js"></script>
        <script src="/js/smoothVehicleMotion.js?v=<?php echo filemtime(BASE_PATH . '/public/js/smoothVehicleMotion.js'); ?>"></script>
        <script type="text/javascript" src="/js/tripDetails.js?v=<?php echo filemtime(BASE_PATH . '/public/js/tripDetails.js'); ?>"></script>
        <script type="module" src="https://cdn.jsdelivr.net/npm/ldrs/dist/auto/hatch.js"></script>
    </head>

    <body data-trip-view="map" class="trip-map-open">

        <div id="trip-map-dialog" class="trip-map-dialog" aria-label="<?= te('tripDetails.mapAria') ?>">
            <div id="trip-map"></div>
            <header class="trip-map-header">
                <a class="trip-map-close" href="/trip-details?<?= htmlspecialchars($_SERVER['QUERY_STRING'] ?? '') ?>" aria-label="<?= te('tripDetails.closeMap') ?>">&larr;</a>
                <div class="trip-map-heading">
                    <span id="trip-map-line" class="trip-map-line-badge">--</span>
                    <div><strong id="trip-map-title"><?= te('tripDetails.mapTitle') ?></strong><small id="trip-map-direction"><?= te('ui.loading') ?></small></div>
                </div>
                <div id="trip-map-status" class="trip-map-status"><span class="trip-map-live-dot"></span><?= te('tripDetails.loadingRoute') ?></div>
                <div id="trip-map-alert" class="trip-map-alert">
                    <?= getIcon('notifications', 15) ?>
                    <label for="trip-map-alert-distance" class="trip-map-alert-label"><?= te('tripDetails.alertNearMe') ?></label>
                    <select id="trip-map-alert-distance" class="trip-map-alert-select">
                        <option value="0"><?= te('tripDetails.alertOff') ?></option>
                        <option value="100">100 m</option>
                        <option value="200">200 m</option>
                        <option value="300">300 m</option>
                        <option value="500">500 m</option>
                        <option value="1000">1 km</option>
                    </select>
                    <small id="trip-map-alert-note" class="trip-map-alert-note" hidden></small>
                </div>
                <details class="trip-map-debug">
                    <summary><?= te('tripDetails.diagTitle') ?></summary>
                    <div id="trip-debug-log" class="trip-debug-log"></div>
                </details>
            </header>
            <div class="trip-map-stops collapsed">
                <button class="trip-map-stops-header" type="button">
                    <span><?= te('tripDetails.tripStops') ?></span>
                    <span class="trip-map-stops-head-right">
                        <span class="trip-map-stops-count" id="trip-map-stops-count"></span>
                        <span class="trip-map-chevron">▾</span>
                    </span>
                </button>
                <div class="trip-map-stops-legend"></div>
                <div class="trip-map-stops-list" id="trip-map-stops-list"></div>
            </div>
        </div>
    </body>
</html>
