<!doctype html>
<html lang="<?= I18n::lang() ?>">
<head>
    <meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <?php
    $SEO = [
        'title' => t('meta.beta.title'),
        'desc' => t('meta.beta.desc'),
        'jsonld' => [
            '@context' => 'https://schema.org',
            '@type' => 'MobileApplication',
            'name' => 'Bussolà',
            'applicationCategory' => 'TravelApplication',
            'operatingSystem' => 'Android',
            'offers' => ['@type' => 'Offer', 'price' => '0', 'priceCurrency' => 'EUR'],
        ],
    ];
    require COMMON_HTML_HEAD;
    ?>
    <link rel="stylesheet" href="/css/feedback.css">
</head>
<body>
    <header class="header-green compact">
        <a href="/profile" class="back-button" aria-label="<?= te('profile.title') ?>">←</a>
        <h1 class="header-title"><?= te('beta.title') ?></h1>
        <p class="header-subtitle"><?= t('beta.subtitle') ?></p>
    </header>
    <main class="feedback-page">
        <div class="feedback-card">
            <div class="feedback-intro"><?= t('beta.intro') ?></div>

            <ol class="beta-steps">
                <li><?= t('beta.step1') ?></li>
                <li><?= t('beta.step2') ?></li>
                <li><?= t('beta.step3') ?></li>
            </ol>

            <?php if (!empty($playStoreUrl)): ?>
                <p class="beta-store">
                    <a class="feedback-submit beta-store-link" href="<?= htmlspecialchars($playStoreUrl, ENT_QUOTES, 'UTF-8') ?>" target="_blank" rel="noopener">
                        <?= te('beta.openStore') ?>
                    </a>
                </p>
            <?php endif; ?>

            <?php if (!empty($playTesterUrl)): ?>
                <p class="beta-store">
                    <a class="feedback-submit beta-store-link" href="<?= htmlspecialchars($playTesterUrl, ENT_QUOTES, 'UTF-8') ?>" target="_blank" rel="noopener">
                        <?= te('beta.optIn') ?>
                    </a>
                </p>
            <?php endif; ?>

            <form id="beta-form" novalidate>
                <label for="beta-email"><?= te('beta.email') ?> <span>*</span></label>
                <input id="beta-email" name="email" type="email" maxlength="190" required placeholder="<?= te('beta.emailPh') ?>" autocomplete="email">
                <small class="beta-hint"><?= te('beta.emailHint') ?></small>

                <label for="beta-name"><?= te('beta.name') ?></label>
                <input id="beta-name" name="name" maxlength="120" autocomplete="name">

                <input class="feedback-honeypot" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
                <p id="beta-status" class="feedback-status" role="status"></p>
                <button class="feedback-submit" type="submit"><?= te('beta.submit') ?></button>
            </form>

            <p class="beta-privacy"><?= t('beta.privacyNote') ?></p>
        </div>
    </main>
    <script src="/js/betaTester.js"></script>
</body>
</html>
