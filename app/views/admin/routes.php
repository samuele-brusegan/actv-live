<!doctype html>
<html lang="it">
<head>
    <?php require COMMON_HTML_HEAD; ?>
    <link rel="stylesheet" href="/css/admin.css">
    <link rel="stylesheet" href="/css/admin-shell.css">
</head>
<body class="admin-page">
<main class="admin-container">
    <header class="admin-header"><h1>Rotte applicative</h1><a class="admin-action" href="/admin/dashboard">Dashboard</a></header>
    <table>
        <thead><tr><th>Percorso</th><th>Gestore</th></tr></thead>
        <tbody>
        <?php ksort($routes); foreach ($routes as $path => $route): ?>
            <tr><td><?= htmlspecialchars($path) ?></td><td><?= htmlspecialchars($route['controller'].'::'.$route['action']) ?></td></tr>
        <?php endforeach ?>
        </tbody>
    </table>
</main>
</body>
</html>
