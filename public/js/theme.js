/**
 * Gestione del tema (chiaro/scuro) dell'applicazione.
 * Utilizza il localStorage per persistere la preferenza dell'utente.
 */

// Apply the saved palette before the first paint, then refresh any theme icons.
updateTheme();
document.addEventListener("DOMContentLoaded", updateTheme);

/**
 * Alterna tra il tema chiaro e quello scuro.
 */
function toggleTheme() {
    const currentTheme = localStorage.getItem("theme");
    const newTheme = currentTheme === "dark" ? "light" : "dark";

    localStorage.setItem("theme", newTheme);
    updateTheme();
}

/**
 * Applica il tema corrente leggendolo dal localStorage.
 * Aggiorna gli attributi del documento e l'icona del selettore.
 */
function updateTheme() {
    let savedTheme;
    try { savedTheme = localStorage.getItem("theme"); } catch { /* Use system appearance. */ }
    const theme = savedTheme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const isDark = theme === "dark";

    // Imposta gli attributi per CSS e Bootstrap
    document.documentElement.setAttribute("data-theme", theme);
    document.documentElement.setAttribute("data-bs-theme", theme);

    const browserColor = document.querySelector('meta[name="theme-color"]');
    if (browserColor) browserColor.content = isDark ? '#00563b' : '#006644';

    // Aggiorna l'icona del tema se presente nella pagina
    const icon = document.getElementById("theme-icon");
    if (icon) {
        icon.src = isDark ? "/svg/dark_mode.svg" : "/svg/light_mode.svg";
    }
}

// Export per Jest
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { toggleTheme, updateTheme };
}

if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
        if (!localStorage.getItem('theme')) updateTheme();
    });
}
