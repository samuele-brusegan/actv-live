<!doctype html>
<html lang="<?= I18n::lang() ?>">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><?php $SEO = ['title' => 'Beta tester - ACTV Live', 'robots' => 'noindex,nofollow']; ?><?php require COMMON_HTML_HEAD; ?><link rel="stylesheet" href="/css/admin.css"><link rel="stylesheet" href="/css/admin-shell.css"></head>
<body class="admin-page">
<main class="admin-container">
    <div class="admin-header"><div><h1>Beta tester Android</h1><p class="text-muted mb-0">Iscrizioni raccolte da /beta. Incolla la lista email nella closed track di Play Console.</p></div><nav class="admin-actions" aria-label="Navigazione amministrazione"><a href="/admin/dashboard" class="admin-action">Dashboard</a><a href="/admin/feedback" class="admin-action">Feedback</a><a href="/admin/beta-testers?export=csv" class="admin-action">Esporta CSV</a><a href="/admin/logout" class="admin-action">Logout</a></nav></div>
    <?php if (empty($testers)): ?><div class="panel-card"><p class="mb-0">Nessun tester iscritto.</p></div><?php else: ?>
    <div class="panel-card">
        <p><strong><?= count($testers) ?></strong> email raccolte — Play Console accetta elenchi separati da virgola:</p>
        <textarea class="beta-emails" rows="4" readonly onclick="this.select()"><?= htmlspecialchars(implode(', ', array_column($testers, 'email'))) ?></textarea>
    </div>
    <div class="panel-card table-responsive"><table class="admin-table"><thead><tr><th>Data</th><th>Email</th><th>Nome</th><th>Stato</th></tr></thead><tbody>
    <?php foreach ($testers as $t): ?><tr><td class="feedback-date"><?= htmlspecialchars((string)$t['created_at']) ?></td><td><a href="mailto:<?= htmlspecialchars($t['email']) ?>"><?= htmlspecialchars($t['email']) ?></a></td><td><?= htmlspecialchars((string)($t['name'] ?? '')) ?></td><td><?= htmlspecialchars($t['status']) ?></td></tr><?php endforeach; ?></tbody></table></div>
    <?php endif; ?>
</main></body></html>
