(function () {
    const form = document.getElementById('beta-form');
    const status = document.getElementById('beta-status');
    if (!form) return;
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        status.className = 'feedback-status';
        status.textContent = 'Invio in corso…';
        try {
            const response = await fetch('/api/beta-tester', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.fromEntries(new FormData(form)))
            });
            const data = await response.json();
            if (!response.ok || !data.success) throw new Error(data.error || 'Errore');
            status.className = 'feedback-status success';
            status.textContent = data.message;
            form.reset();
        } catch (error) {
            status.className = 'feedback-status error';
            status.textContent = error.message || 'Impossibile inviare l\'iscrizione.';
        } finally {
            button.disabled = false;
        }
    });
})();
