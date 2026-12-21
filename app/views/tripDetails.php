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

    <body data-trip-view="stops">

    <!-- Header -->
    <div class="header-green">
        <a href="javascript:history.back()" class="back-button" aria-label="<?= te('ui.back') ?>">
            <?= getIcon('arrow_back', 24) ?>
        </a>
        <h1 class="visually-hidden"><?= te('meta.tripDetails.title') ?></h1>

            <div class="trip-header-info">
                <div class="line-info">
                    <div class="line-box line-badge" id="line-number">--</div>
                </div>
                <div class="direction-info">
                    <div class="direction-label"><?= te('tripDetails.direction') ?></div>
                    <div class="direction-name" id="direction-name"><?= te('ui.loading') ?></div>
                </div>
            </div>

            <div class="time-remaining" id="time-container" style="display: none;">
                <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" fill="currentColor" viewBox="0 0 16 16">
                    <path d="M8 3.5a.5.5 0 0 0-1 0V9a.5.5 0 0 0 .252.434l3.5 2a.5.5 0 0 0 .496-.868L8 8.71V3.5z" />
                    <path d="M8 16A8 8 0 1 0 8 0a8 8 0 0 0 0 16zm7-8A7 7 0 1 1 1 8a7 7 0 0 1 14 0z" />
                </svg>
                <span id="time-text">-- min</span>
                <span id="time-delay" class="time-delay"></span>
            </div>
        </div>

        <div class="main-card">
            <div class="ride-choice" hidden>
                <label for="ride-stop"><?= te('profile.alight') ?></label>
                <select id="ride-stop"><option value=""><?= te('profile.choose') ?></option></select>
                <small id="push-status" role="status"></small>
            </div>
            <div id="stops-container">
                <div class="loading-state">
                    <div style="display: flex; flex-direction: column; align-items: center; gap: 10px;">
                        <l-hatch
                            size="28"
                            stroke="4"
                            speed="3.5"
                            color="black" 
                        ></l-hatch>
                        <br>

                        <?= te('tripDetails.loadingStops') ?>
                    </div>
                </div>
            </div>
        </div>

        <a class="trip-fab" href="/trip-map?<?= htmlspecialchars($_SERVER['QUERY_STRING'] ?? '') ?>" aria-label="<?= te('tripDetails.mapTab') ?>" title="<?= te('tripDetails.mapTab') ?>">
            <?= getIcon('bus', 28) ?>
        </a>
    </body>
</html>
