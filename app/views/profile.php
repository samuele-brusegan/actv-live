<!DOCTYPE html>
<html lang="<?= I18n::lang() ?>">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <?php
    $SEO = ['title' => t('profile.title') . ' — Bussolà', 'robots' => 'noindex,follow'];
    require COMMON_HTML_HEAD;
    $select = static function ($id, $label, $items) { ?>
        <label class="setting"><?= te('profile.' . $label) ?>
            <select id="<?= $id ?>">
                <?php foreach ($items as $value => $text): ?>
                <option value="<?= $value ?>"><?= htmlspecialchars($text) ?></option>
                <?php endforeach; ?>
            </select>
        </label>
    <?php };
    $off = te('tripDetails.alertOff');
    ?>
    <link rel="stylesheet" href="/css/profile.css">
    <script defer src="/js/favoriteRoutes.js"></script>
    <script defer src="/js/notifications.js"></script>
    <script defer src="/js/alertRoutes.js"></script>
    <script defer src="/js/profile.js"></script>
</head>
<body class="profile-page">
<header class="profile-heading">
    <div><h1><?= te('profile.title') ?></h1><p><?= te('profile.device') ?></p></div>
</header>
<main class="profile-grid">
    <div>
        <section>
            <h2><?= te('profile.alerts') ?></h2>
            <label class="setting"><?= te('profile.watch') ?><input type="checkbox" role="switch" id="alerts"></label>
            <p id="push-status" role="status"></p>
            <div id="monitor-list"></div>
            <button type="button" class="route-add" id="route-add"><?= te('alerts.add') ?></button>
            <div id="route-editor" hidden>
                <label for="route-stop"><?= te('alerts.stop') ?></label>
                <input type="search" id="route-stop" autocomplete="off" placeholder="<?= te('stops.searchPh') ?>">
                <div id="route-matches"></div>
                <p id="route-message" role="status"></p>
                <fieldset id="route-choices" hidden>
                    <legend><?= te('alerts.choose') ?></legend>
                    <input type="search" id="route-filter" aria-label="<?= te('alerts.search') ?>" placeholder="<?= te('alerts.search') ?>">
                    <div id="route-options-list"></div>
                </fieldset>
                <div class="route-buttons">
                    <button type="button" id="route-cancel"><?= te('stationSelector.cancel') ?></button>
                    <button type="button" id="route-save" disabled><?= te('alerts.save') ?></button>
                </div>
            </div>
            <details>
                <summary><span><?= te('profile.when') ?><small id="alert-schedule"></small></span></summary>
            <?php
            $select('arrival', 'before', [0=>$off,5=>'5 min',10=>'10 min',15=>'15 min']);
            $select('threshold', 'delay', [3=>'3 min',5=>'5 min',10=>'10 min',15=>'15 min']);
            ?>
            <label class="setting"><?= te('profile.passed') ?><input type="checkbox" role="switch" id="passed"></label>
                <fieldset><legend><?= te('profile.days') ?></legend><div class="days" id="days"></div></fieldset>
                <div class="hours">
                    <label><?= te('profile.from') ?> <input type="time" required id="from"></label>
                    <label><?= te('profile.to') ?> <input type="time" required id="to"></label>
                </div>
                <p><?= te('profile.hours') ?></p>
            </details>
        </section>
        <section>
            <h2><?= te('profile.ride') ?></h2>
            <?php
            $select('radius','near',[0=>$off,100=>'100 m',200=>'200 m',300=>'300 m',500=>'500 m',1000=>'1 km']);
            $select('alight','alight',[1=>t('profile.one'),2=>t('profile.two')]);
            ?>
            <div id="ride-list"></div>
            <p><?= te('profile.rideInfo') ?> <?= te('profile.single') ?></p>
        </section>
    </div>
    <div>
        <section>
            <h2><?= te('profile.travel') ?></h2>
            <?php
            $select('optimize','opt',['time'=>t('profile.time'),'transfers'=>t('profile.transfers'),'walking'=>t('profile.walking')]);
            $select('service','map',['both'=>t('profile.both'),'automobilistico'=>t('ui.buses'),'navigation'=>t('ui.vaporetti')]);
            ?>
        </section>
        <section>
            <h2><?= te('profile.saved') ?></h2>
            <div id="saved-list"></div>
        </section>
        <section>
            <h2><?= te('profile.app') ?></h2>
            <?php
            $select('theme-choice','theme',['system'=>t('profile.system'),'light'=>t('profile.light'),'dark'=>t('profile.dark')]);
            $select('language','language',['it'=>'Italiano','en'=>'English']);
            ?>
        </section>
        <section>
            <h2><?= te('profile.links') ?></h2>
            <?php foreach (['/delay-stats'=>'js.appShell.delays','/feedback'=>'feedback.title','/beta'=>'profile.beta','/privacy'=>'profile.privacy','/credits'=>'credits.title'] as $url=>$key): ?>
            <a class="profile-link" href="<?= $url ?>"><?= te($key) ?></a>
            <?php endforeach; ?>
        </section>
    </div>
</main>
</body>
</html>
