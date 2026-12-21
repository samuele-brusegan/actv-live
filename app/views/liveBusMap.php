<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">

    <!-- Leaflet -->
    <link rel="stylesheet" href="https://unpkg.com/leaflet/dist/leaflet.css" />
    <script src="https://unpkg.com/leaflet/dist/leaflet.js"></script>

    <?php
    $SEO = ['title' => t('meta.liveMap.title'), 'desc' => t('meta.liveMap.desc')];
    require COMMON_HTML_HEAD;
    ?>
    <?php $lines = ($_GET['view'] ?? '') === 'lines'; ?>
    <?php $mapStylesheet = $lines ? '/css/linesMap.css' : '/css/liveBusMap.css'; ?>
    <link rel="stylesheet" href="<?= $mapStylesheet ?>?v=<?= filemtime(BASE_PATH . '/public' . $mapStylesheet) ?>">
    <script src="/js/mapViews.js"></script>
    <?php if ($lines): ?>
        <script src="/js/smoothVehicleMotion.js?v=<?= filemtime(BASE_PATH . '/public/js/smoothVehicleMotion.js') ?>"></script>
        <script src="/js/mapRouteLanes.js"></script>
        <script defer src="/js/linesMap.js"></script>
    <?php else: ?>
        <script src="/js/tour.js"></script>
    <?php endif ?>
</head>
<body id="<?= $lines ? 'lines-map-page' : 'vehicles-map-page' ?>">
    <header class="view-bar map-links">
        <nav class="mode-tabs" aria-label="<?= te('tripDetails.mapTab') ?>">
            <a href="/live-map" <?= !$lines ? 'aria-current="page"' : '' ?>><?= te('flow.vehicles') ?></a>
            <a href="/live-map?view=lines" <?= $lines ? 'aria-current="page"' : '' ?>><?= te('profile.lines') ?></a>
        </nav>
        <a href="/line-schedule" class="icon-button" title="<?= te('profile.schedules') ?>" aria-label="<?= te('profile.schedules') ?>"><?= getIcon('schedule', 24) ?></a>
    </header>
    <?php require __DIR__ . ($lines ? '/common/mapLines.php' : '/common/mapVehicles.php'); ?>
</body>
</html>
