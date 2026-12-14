/* ── SPEDIZIONE GRATUITA ─────────────────────────────────────
 * Soglia e tariffe mostrate nel carrello. Le stesse cifre stanno in
 * api/create-checkout-session.js, che è quello che conta davvero: se le
 * cambi, cambiale in tutti e due i posti (e nella pagina spedizione.html).
 *
 *   ikariFreeShip.render(contenitore, subtotaleInEuro, elementoEtichetta?)
 *     disegna (o aggiorna) la barra in cima al contenitore e, se dato,
 *     scrive nell'etichetta il costo della spedizione Standard.
 */
(function () {
  const FREE_FROM = 69.99;          // gratuita per subtotali sopra questa cifra
  const RATES = { standard: 5.90, express: 12.90 };

  const fmt = (n) => '€' + n.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const isFree = (subtotal) => subtotal > FREE_FROM;
  const missing = (subtotal) => Math.max(0, Math.round((FREE_FROM + 0.01 - subtotal) * 100) / 100);
  const standardCost = (subtotal) => (isFree(subtotal) ? 0 : RATES.standard);

  function injectStyle() {
    if (document.getElementById('freeShipStyle')) return;
    const css = `
      .free-ship { display: flex; flex-direction: column; gap: 8px; padding: 2px 0 4px; }
      .free-ship-msg { margin: 0; font-size: 12px; line-height: 1.45; letter-spacing: .02em; color: var(--dark, #0c0c0c); }
      .free-ship-msg strong { color: var(--red, #c41230); font-weight: 700; }
      .free-ship.is-free .free-ship-msg strong { color: #1f7a4a; }
      .free-ship-track { position: relative; height: 6px; border-radius: 999px; overflow: hidden;
        background: rgba(0, 0, 0, .08); }
      html.dark .free-ship-track { background: rgba(255, 255, 255, .14); }
      .free-ship-fill { position: absolute; inset: 0 auto 0 0; width: 0; border-radius: inherit;
        background: var(--red, #c41230); transition: width .5s cubic-bezier(.16, 1, .3, 1), background-color .3s; }
      .free-ship.is-free .free-ship-fill { background: #1f7a4a; }
      @media (prefers-reduced-motion: reduce) { .free-ship-fill { transition: none; } }`;
    const style = document.createElement('style');
    style.id = 'freeShipStyle';
    style.textContent = css;
    document.head.appendChild(style);
  }

  function render(container, subtotal, labelEl) {
    if (!container) return;
    injectStyle();
    let box = container.querySelector(':scope > .free-ship');
    if (!box) {
      box = document.createElement('div');
      box.className = 'free-ship';
      box.innerHTML = '<p class="free-ship-msg" aria-live="polite"></p>'
        + '<div class="free-ship-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="Avanzamento verso la spedizione gratuita"><div class="free-ship-fill"></div></div>';
      container.prepend(box);
    }
    const free = isFree(subtotal);
    const pct = free ? 100 : Math.max(0, Math.min(100, (subtotal / (FREE_FROM + 0.01)) * 100));
    box.classList.toggle('is-free', free);
    box.querySelector('.free-ship-msg').innerHTML = free
      ? '<strong>Hai la spedizione gratuita!</strong> Te la offriamo noi.'
      : `Ti mancano <strong>${fmt(missing(subtotal))}</strong> per la spedizione gratuita.`;
    box.querySelector('.free-ship-fill').style.width = pct.toFixed(1) + '%';
    box.querySelector('.free-ship-track').setAttribute('aria-valuenow', String(Math.round(pct)));
    if (labelEl) labelEl.textContent = free ? 'GRATUITA' : fmt(RATES.standard);
  }

  window.ikariFreeShip = { FREE_FROM, RATES, isFree, missing, standardCost, render, fmt };
})();
