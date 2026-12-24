<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <?php
        $SEO = ['title' => t('meta.routeFinder.title'), 'desc' => t('meta.routeFinder.desc')];
        require COMMON_HTML_HEAD;
        ?>
        <link rel="stylesheet" href="/css/structure/structure-routeFinder.css">
        <link rel="stylesheet" href="/css/routeFinder.css">
        <script src="/js/favoriteRoutes.js"></script>
        <script src="/js/notifications.js"></script>
        <script src="/js/routeFinder.js"></script>
    </head>
    <body>

        <!-- Header -->
        <header class="tab-heading">
            <h1><?= te('profile.routes') ?></h1>
            <a href="/line-schedule?view=trips" class="icon-button" title="<?= te('home.btnTrip') ?>" aria-label="<?= te('home.btnTrip') ?>"><?= getIcon('schedule', 24) ?></a>
        </header>

        <!-- Main Content -->
        <div class="main-content">

            <!-- Tragitti preferiti (nascosti se vuoti) -->
            <div class="favorite-routes-section" id="favorite-routes-section" style="display: none;">
                <div class="section-label"><?= te('routeFinder.favRoutes') ?></div>
                <div id="push-status" role="status" class="small"></div>
                <div id="favorite-routes-list"></div>
            </div>
            
            <!-- Origin Selection -->
            <button type="button" class="selection-card" onclick="choosePlace('origin')">
                <span class="selection-icon">📍</span>
                <span class="selection-content">
                    <span class="selection-label"><?= te('routeFinder.departure') ?></span>
                    <span class="selection-value" id="origin-value"><?= te('routeFinder.selectDeparture') ?></span>
                </span>
            </button>

            <!-- Swap Button -->
            <button class="swap-button" aria-label="<?= te('routeFinder.swap') ?>" onclick="swapStations()">⇅</button>

            <!-- Destination Selection -->
            <button type="button" class="selection-card" onclick="choosePlace('destination')">
                <span class="selection-icon">📍</span>
                <span class="selection-content">
                    <span class="selection-label"><?= te('routeFinder.destination') ?></span>
                    <span class="selection-value" id="destination-value"><?= te('routeFinder.selectDestination') ?></span>
                </span>
            </button>

            <!-- Date/Time Triggers -->
            <div class="datetime-section">
                <div class="section-label"><?= te('routeFinder.dateTime') ?></div>
                <div class="datetime-inputs">
                    <button type="button" class="datetime-trigger" onclick="openDateModal()">
                        <span id="display-date"><?= date('d/m/Y') ?></span>
                        <span class="chevron">›</span>
                    </button>
                    <button type="button" class="datetime-trigger" onclick="openTimeModal()">
                        <span id="display-time"><?= date('H:i') ?></span>
                        <span class="chevron">›</span>
                    </button>
                    <button class="leave-now" type="button" onclick="leaveNow()"><?= te('routeFinder.now') ?></button>
                </div>
            </div>

            <details class="journey-options">
                <summary><?= te('routeFinder.options') ?></summary>

            <!-- Optimization Selector -->
            <div class="optimize-section">
                <div class="section-label"><?= te('routeFinder.optimize') ?></div>
                <div class="optimize-pills">
                    <button class="optimize-pill active" data-value="time"><?= te('routeFinder.optTime') ?></button>
                    <button class="optimize-pill" data-value="transfers"><?= te('routeFinder.optTransfers') ?></button>
                    <button class="optimize-pill" data-value="walking"><?= te('routeFinder.optWalking') ?></button>
                </div>
            </div>

            <!-- Return Trip Toggle -->
            <div class="toggle-container">
                <span class="toggle-label"><?= te('routeFinder.return') ?></span>
                <label class="toggle-switch">
                    <input type="checkbox" id="return-toggle" onchange="toggleReturn()">
                    <span class="toggle-slider"></span>
                </label>
            </div>

            <!-- Return Time (visibile solo con "ritorno" attivo) -->
            <div class="datetime-section return-section" id="return-section" style="display: none;">
                <div class="section-label"><?= te('routeFinder.returnTime') ?></div>
                <div class="datetime-inputs">
                    <button type="button" class="datetime-trigger" onclick="openTimeModal('return')">
                        <span id="display-return-time">--:--</span>
                        <span class="chevron">›</span>
                    </button>
                </div>
            </div>

            </details>

            <!-- Search Button -->
            <button class="search-button" onclick="searchRoutes()"><?= te('routeFinder.search') ?></button>

        </div>

        <dialog id="address-picker" aria-labelledby="address-title">
            <div class="address-heading">
                <h2 id="address-title"></h2>
                <button type="button" class="station-picker-close" onclick="this.closest('dialog').close()" aria-label="<?= te('routeFinder.close') ?>">×</button>
            </div>
            <form id="address-form">
                <label for="address-query"><?= te('routeFinder.address') ?></label>
                <div class="address-line">
                    <input type="search" id="address-query" required minlength="3" maxlength="200" enterkeyhint="search" autocomplete="off" placeholder="<?= te('routeFinder.example') ?>" autofocus>
                    <button><?= te('routeFinder.lookup') ?></button>
                </div>
            </form>
            <p id="address-status" role="status"></p>
            <div id="address-results"></div>
            <button type="button" id="pick-stop"><?= te('routeFinder.stopInstead') ?> →</button>
            <small>© OpenStreetMap contributors</small>
        </dialog>
        <div id="station-picker-panel" class="station-picker-panel" aria-hidden="true">
            <div class="station-picker-dialog" role="dialog" aria-modal="true" aria-labelledby="station-picker-title">
                <div class="station-picker-head">
                    <h2 id="station-picker-title" class="picker-compact-title"><?= te('routeFinder.pickStop') ?></h2>
                    <button type="button" class="station-picker-close" onclick="closeStationPicker()" aria-label="<?= te('routeFinder.close') ?>">×</button>
                </div>
                <iframe id="station-picker-frame" title="<?= te('routeFinder.pickStopTitle') ?>" loading="lazy"></iframe>
            </div>
        </div>

        <!-- Date Modal -->
        <div id="date-modal" class="modal-overlay">
            <div class="modal-content">
                <div class="modal-handle"></div>
                
                <!-- Simple Calendar Header -->
                <div class="calendar-header">
                    <button class="btn" style="font-size: 24px;" onclick="changeMonth(-1)">‹</button>
                    <span id="calendar-month-year">September 2025</span>
                    <button class="btn" style="font-size: 24px;" onclick="changeMonth(1)">›</button>
                </div>
                
                <!-- Calendar Grid -->
                <div class="calendar-grid" id="calendar-grid">
                    <!-- Days will be generated by JS -->
                </div>

                <div class="modal-actions">
                    <button class="btn-primary" onclick="confirmDate()"><?= te('routeFinder.done') ?></button>
                    <button class="btn-outline" onclick="closeDateModal()"><?= te('routeFinder.cancel') ?></button>
                </div>
            </div>
        </div>

        <!-- Time Modal -->
        <div id="time-modal" class="modal-overlay">
            <div class="modal-content">
                <div class="modal-handle"></div>
                
                <div class="time-picker-container">
                    <div class="time-picker-wheel" id="hour-wheel">
                        <!-- Hours generated by JS -->
                    </div>
                    <div class="time-picker-separator">:</div>
                    <div class="time-picker-wheel" id="minute-wheel">
                        <!-- Minutes generated by JS -->
                    </div>
                    <div class="time-picker-highlight"></div>
                </div>

                <div class="modal-actions">
                    <button class="btn-primary" onclick="confirmTime()"><?= te('routeFinder.done') ?></button>
                    <button class="btn-outline" onclick="closeTimeModal()"><?= te('routeFinder.cancel') ?></button>
                </div>
            </div>
        </div>
    </body>
</html>
