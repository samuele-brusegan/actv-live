<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <?php
        $picking = $picking ?? false;
        $SEO = !$picking ? ['title'=>t('meta.stops.title'), 'desc'=>t('meta.stops.desc')] : ['title' => t('meta.stationSelector.title'), 'desc' => t('meta.stationSelector.desc'), 'robots' => 'noindex,follow'];
        require COMMON_HTML_HEAD;
        ?>

        <link rel="stylesheet" href="/css/structure/structure-stopList.css">
        <link rel="stylesheet" href="/css/structure/structure-stationSelector.css">
        <link rel="stylesheet" href="/css/stationSelector.css">

        <?php if (!$picking): ?><script src="/js/tour.js"></script><?php endif ?>
        <script src="/js/lineTags.js"></script>
        <script src="/js/stationSelector.js"></script>
    </head>
    <body class="<?= (($_GET['embedded'] ?? '') === '1') ? 'embedded-picker' : '' ?>">

        <?php if (!$picking): ?>
        <header class="tab-heading"><h1><?= te('js.appShell.stops') ?></h1><a href="/line-schedule" class="icon-button" title="<?= te('profile.schedules') ?>" aria-label="<?= te('profile.schedules') ?>"><?= getIcon('schedule', 24) ?></a></header>
        <?php else: ?>
        <div class="header-green">
            <a href="/route-finder" class="back-button" aria-label="<?= te('ui.back') ?>"><?= getIcon('arrow_back', 24) ?></a>
            <h1 class="header-title">
                <?php
                $type = $_GET['type'] ?? 'origin';
                echo $type === 'origin' ? t('stationSelector.origin') : t('stationSelector.destination');
                ?>
            </h1>
        </div>

        <?php endif ?>
        <div class="main-content">

            <!-- Search Bar -->
            <div class="search-container">
                <input type="text" id="search-input" class="search-input" aria-label="<?= te('stops.searchPh') ?>" placeholder="<?= te('stops.searchPh') ?>" oninput="filterStops()">
            </div>

            <div class="stop-tools">
                <select id="stop-zone" aria-label="<?= te('flow.zone') ?>"><option value=""><?= te('flow.zone') ?></option></select>
                <button type="button" id="stop-near" aria-pressed="false"><?= te('flow.near') ?></button>
            </div>
            <div role="status" id="stop-status"></div>
            <div id="recent-section" style="display: none;">
                <div class="picker-section-title"><?= te('stationSelector.recent') ?></div>
                <div id="recent-list"></div>
            </div>

            <!-- Favorites Section -->
            <div id="favorites-section" style="display: none;">
                <div class="picker-section-title"><?= te('stationSelector.favorites') ?></div>
                <div id="favorites-list"></div>
            </div>

            <!-- All Stops Section -->
            <div id="all-stops-section" style="display: none;">
                <div class="section-title"><?= te('stationSelector.all') ?></div>
                <div id="all-stops-list" style="margin-bottom: 10px;"></div>
            </div>

        </div>

        <?php if ($picking): ?>
        <div class="action-buttons">
            <button class="mb-1 btn-secondary" onclick="cancelSelection()"><?= te('stationSelector.cancel') ?></button>
            <button class="mt-1 btn-primary" onclick="confirmSelection()"><?= te('stationSelector.done') ?></button>
        </div>
    <?php endif ?>
    </body>
</html>
