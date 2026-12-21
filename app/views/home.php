<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <!-- CSS di Leaflet -->
        <link rel="stylesheet" href="https://unpkg.com/leaflet/dist/leaflet.css" />
        <?php
        $SEO = [
            'title' => t('meta.home.title'),
            'desc' => t('meta.home.desc'),
            'jsonld' => [
                '@context' => 'https://schema.org',
                '@type' => 'WebApplication',
                'name' => 'Bussolà',
                'applicationCategory' => 'TravelApplication',
                'operatingSystem' => 'Web',
                'inLanguage' => ['it', 'en'],
                'description' => t('meta.home.desc'),
            ],
        ];
        require COMMON_HTML_HEAD;
        ?>
        <link rel="stylesheet" href="/css/structure/structure-home.css">
        <link rel="stylesheet" href="/css/home.css">

        <!-- JavaScript di Leaflet -->
        <script src="https://unpkg.com/leaflet/dist/leaflet.js"></script>
        <script src='https://api.mapbox.com/mapbox.js/plugins/leaflet-fullscreen/v1.0.1/Leaflet.fullscreen.min.js'></script>
        <link href='https://api.mapbox.com/mapbox.js/plugins/leaflet-fullscreen/v1.0.1/leaflet.fullscreen.css' rel='stylesheet' />
        <script src="/components/StopCard.js"></script>
        <script src="/js/tour.js"></script>
        <script src="/js/widget.js"></script>
        <script src="https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js" integrity="sha384-8FWZA6BGMXhsfO+BLtrJK0We6gg5o1JyO8xQm6peWDEUs17ACA5ziE/NIAkl9z2k" crossorigin="anonymous"></script>
        <script src="/js/lineTags.js"></script>
        <script src="/js/script-home.js"></script>
    </head>
    <body class="home-page">

        <header class="tab-heading home-heading">
            <div class="home-brand">
                <h1>Bussolà</h1>
                <a href="/line-schedule" class="icon-button" title="<?= te('profile.schedules') ?>" aria-label="<?= te('profile.schedules') ?>"><?= getIcon('schedule', 24) ?></a>
                <button type="button" id="qr-btn" class="icon-button" onclick="showQrDialog(window.location.href)" title="<?= te('home.qr') ?>" aria-label="<?= te('home.qr') ?>"><?= getIcon('qr_code', 26) ?></button>
            </div>
            <form class="home-search" action="/stopList" role="search">
                <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
                <input id="home-query" name="q" type="search" autocomplete="off" aria-controls="home-results" aria-label="<?= te('home.searchStop') ?>" placeholder="<?= te('home.query') ?>">
            </form>
        </header>
        <main class="main-content">
            <section id="home-results" hidden>
                <div class="home-section-head"><h2 class="section-title" aria-live="polite"></h2>
                    <button type="button" id="home-clear"><?= te('stationSelector.cancel') ?></button>
                </div>
                <div class="home-stops" id="home-matches"></div>
                <a id="all-results" href="/stopList"><?= te('home.moreStops') ?> →</a>
            </section>
            <div id="home-dashboard">
            <script defer src="/js/journey.js"></script>
            <section id="active-journey" class="journey-resume" hidden>
                <div class="journey-resume-label"><?= te('flow.active') ?></div>
                <h2 class="journey-resume-route" aria-live="polite"></h2>
                <p id="journey-next"></p>
                <p id="journey-margin"></p>
                <button type="button" id="journey-replan" class="journey-start" hidden></button>
                <div class="journey-resume-actions">
                    <a class="resume-primary" href="/route-details?active=1"><?= te('flow.details') ?></a>
                    <button class="btn-secondary" id="journey-end"><?= te('flow.end') ?></button>
                </div>
            </section>
            <section id="journey-resume" class="journey-resume" aria-labelledby="journey-resume-title">
                <div class="journey-resume-label"><?= te('home.lastJourney') ?></div>
                <h2 id="journey-resume-title" class="journey-resume-route"></h2>
                <div class="journey-resume-actions">
                    <a href="/route-results" class="resume-primary" id="resume-journey"><?= te('home.resume') ?></a>
                    <a href="/route-finder" class="resume-secondary"><?= te('home.edit') ?></a>
                </div>
            </section>

            <a class="home-plan" href="/route-finder">
                <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="5" cy="6" r="3"/><circle cx="19" cy="18" r="3"/><path d="M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9"/></svg>
                <span><?= te('home.plan') ?></span><span aria-hidden="true">→</span>
            </a>
            <section id="favorites-section" hidden>
                <div class="home-section-head"><h2 class="section-title"><?= te('home.favStops') ?></h2>
                    <a href="/profile"><?= te('home.edit') ?></a></div>
                <div class="home-stops" id="favorites-list"></div>
            </section>
            <section id="nearby-section">
                <div class="home-section-head">
                    <h2 class="section-title"><?= te('home.nearby') ?></h2>
                    <button type="button" id="home-map-toggle" aria-controls="map-container" aria-expanded="false">
                        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M2 5l7-3 6 3 7-3v17l-7 3-6-3-7 3ZM9 2v17m6-14v17"/></svg>
                        <span><?= te('home.map') ?></span>
                    </button>
                </div>
                <div id="status" role="status"><?= te('home.waitingGeo') ?></div>
                <div id="map-container" hidden><div id="map"></div></div>
                <div class="home-stops" id="nearby-list"></div>
                <a class="home-primary-action" href="/stopList"><?= te('home.moreStops') ?><span aria-hidden="true">→</span></a>
            </section>
            <nav class="home-actions" aria-label="<?= te('profile.lines') ?>">
                <a href="/live-map?view=lines"><?= te('js.appShell.linesMap') ?></a>
                <a href="/line-schedule?view=trips"><?= te('home.btnTrip') ?></a>
            </nav>
            <section id="home-tutorial" class="home-welcome" aria-labelledby="home-actions-title" style="display:none;">
                <div class="eyebrow"><?= te('home.welcome') ?></div>
                <h2 id="home-actions-title"><?= te('home.tourTitle') ?></h2>
                <p class="home-tutorial-text"><?= te('home.tourText') ?></p>
                <div class="home-tutorial-actions">
                    <button type="button" class="btn btn-primary rounded-pill px-4 py-2" onclick="ACTVTour.start()"><?= te('home.tourStart') ?></button>
                    <button type="button" class="btn btn-outline-secondary rounded-pill px-4 py-2" onclick="dismissHomeTutorial()"><?= te('home.tourSkip') ?></button>
                </div>
            </section>

            </div>
            <div id="important-info-btn" class="hidden">!</div>
            <div id="important-info-toast" style="display: none;"></div>

            <details class="mit-licence" id="footer-licence">
                <summary><?= te('home.about') ?></summary>
                MIT License (2025–2026)
                <hr>
                <?= te('home.devBy') ?> <a href="https://github.com/samuele-brusegan">Samuele Brusegan</a> <br>
                <?= te('home.designBy') ?> <a href="https://github.com/andreadavanzo09-bit">Andrea Davanzo</a> <br>
                <br>
                <a href="https://github.com/samuele-brusegan/actv-live">GitHub</a> ·
                <a href="/credits"><?= te('credits.title') ?></a> <br>
                <br>
                <small><?= t('home.unofficial') ?></small>
            </details>

        </main>
    </body>
</html>
