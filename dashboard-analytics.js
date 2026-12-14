/*
 * Analytics della dashboard IkariTokyo: le viste del gestionale Kaioken
 * (Panoramica, Incassi, Clienti, Prodotti, Report) senza la cucina.
 * I numeri arrivano già calcolati da /api/dashboard?op=analytics; qui si
 * disegnano. Dietro c'è il codice di sicurezza (DASHBOARD_ANALYTICS_CODE):
 * finché la sezione è chiusa il server non manda nessun numero.
 *
 * Nessuna libreria di grafici: SVG a mano. GSAP (già usato dal sito) dà le
 * animazioni; se manca, o se si è chiesto meno movimento, tutto compare fermo.
 */
(() => {
  const API = '/api/dashboard';
  const VISTE = [
    { v: 'panoramica', label: 'Panoramica' },
    { v: 'incassi', label: 'Incassi' },
    { v: 'clienti', label: 'Clienti' },
    { v: 'prodotti', label: 'Prodotti' },
    { v: 'report', label: 'Report' },
  ];
  const A_GIORNI = new Set(['incassi', 'clienti', 'prodotti']);
  const RANGES = [7, 14, 30, 90];
  const PERIODI = [['today', 'Oggi'], ['week', '7 giorni'], ['month', '30 giorni'], ['all', 'Tutto']];

  // Colori dei grafici (validati sul fondo scuro): rosso Ikari, oro, blu.
  const C = {
    red: '#e0283f', gold: '#c0902a', blue: '#4f8fe0', paper: '#f2efe9', dim: '#b9b3aa', ink: '#0c0c0c',
    redDeep: '#8f0f22', redGlow: '#ff5468', goldSoft: '#dcb565', prev: 'rgba(242,239,233,.45)', grid: 'rgba(242,239,233,.08)',
  };
  const CAT = [
    { k: 'tshirt', nome: 'T-Shirt', colore: C.red },
    { k: 'felpa', nome: 'Felpe', colore: C.gold },
    { k: 'spedizione', nome: 'Spedizione', colore: C.blue },
  ];
  const VIA_COLORE = { standard: C.red, gratuita: C.gold, express: C.blue, nessuna: C.dim };

  /* ── formati ── */
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nf = (o) => new Intl.NumberFormat('it-IT', o);
  const euro = (v) => nf({ style: 'currency', currency: 'EUR' }).format(v || 0);
  const euroTondo = (v) => nf({ style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(Math.round(v || 0));
  const intero = (v) => nf().format(Math.round(v || 0));
  const compatto = (v) => (Math.abs(v) >= 10000 ? `${nf({ maximumFractionDigits: 1 }).format(v / 1000)}k` : intero(v));
  const F = { euro, euroTondo, intero };
  const giornoBreve = (g) => new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${g}T12:00:00Z`));
  const giornoLungo = (g) => new Intl.DateTimeFormat('it-IT', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${g}T12:00:00Z`));
  const dataOra = (ms) => new Date(ms).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  const intervallo = (dal, al) => `${giornoBreve(dal)} – ${giornoBreve(al)}`;

  const G = () => (window.gsap && !ridotto() ? window.gsap : null);
  const ridotto = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ── stato ── */
  const S = { vista: 'panoramica', q: {}, dati: null, token: 0, keep: null, attivo: false, pillPrima: {}, scelto: null, cerca: '' };
  const root = () => document.getElementById('analytics');

  async function call(op, body, query) {
    const url = `${API}?op=${op}${query ? '&' + query : ''}`;
    const opts = body === undefined
      ? { credentials: 'same-origin' }
      : { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Ikari-Dashboard': '1' }, body: JSON.stringify(body) };
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      if (window.ikariDash) window.ikariDash.showLogin();
      throw new Error('Sessione scaduta');
    }
    return { status: res.status, ok: res.ok, data };
  }

  /* ── indirizzi: #analytics/incassi?r=30 ── */
  function leggiHash() {
    const m = /^#analytics(?:\/([a-z]+))?(?:\?(.*))?$/.exec(location.hash);
    const vista = m && VISTE.some((x) => x.v === m[1]) ? m[1] : 'panoramica';
    const q = Object.fromEntries(new URLSearchParams((m && m[2]) || ''));
    return { vista, q };
  }
  const hrefVista = (v, q) => {
    const p = new URLSearchParams(q || {}).toString();
    return `#analytics/${v}${p ? '?' + p : ''}`;
  };
  const range = () => (RANGES.includes(Number(S.q.r)) ? Number(S.q.r) : 30);
  const periodo = () => (PERIODI.some(([k]) => k === S.q.period) ? S.q.period : 'month');

  /* ── entrata e uscita ── */
  async function show() {
    S.attivo = true;
    const { vista, q } = leggiHash();
    const cambiata = vista !== S.vista;
    S.vista = vista; S.q = q;
    if (cambiata) { S.scelto = null; S.cerca = ''; }
    await carica();
  }
  function hide() {
    S.attivo = false;
    stopKeep();
  }

  async function carica() {
    const t = ++S.token;
    const el = root();
    if (!el.querySelector('.kx-body')) el.innerHTML = `<div class="wrap"><div class="kx-loading">Carico gli Analytics…</div></div>`;
    else el.querySelector('.kx-body').style.opacity = '.45';
    const q = new URLSearchParams({ vista: S.vista });
    if (S.vista === 'panoramica') q.set('period', periodo());
    if (A_GIORNI.has(S.vista)) q.set('r', String(range()));
    if (S.vista === 'report') for (const k of ['dal', 'al', 'cdal', 'cal']) if (S.q[k]) q.set(k, S.q[k]);
    let r;
    try { r = await call('analytics', undefined, q.toString()); } catch (err) { if (t === S.token) errore(err.message); return; }
    if (t !== S.token || !S.attivo) return;
    if (r.status === 423) { stopKeep(); return lucchetto(r.data.lock); }
    if (!r.ok) return errore(r.data.error || 'Errore');
    S.dati = r.data.dati;
    disegna();
    startKeep();
  }

  function errore(msg) {
    root().innerHTML = `<div class="wrap"><div class="kx-loading">${esc(msg)} · <button class="kx-btn" type="button" data-kx="riprova">Riprova</button></div></div>`;
  }

  /* Il permesso del codice dura 2 minuti: lo rinnova la pagina finché è aperta e visibile. */
  function startKeep() {
    stopKeep();
    S.keep = setInterval(tocca, 60_000);
    document.addEventListener('visibilitychange', tocca);
  }
  function stopKeep() {
    clearInterval(S.keep); S.keep = null;
    document.removeEventListener('visibilitychange', tocca);
  }
  async function tocca() {
    if (!S.attivo || document.visibilityState !== 'visible') return;
    try {
      const r = await call('analytics-keepalive', {});
      if (r.status === 423) { stopKeep(); lucchetto(r.data.lock); }
    } catch { /* la prossima volta */ }
  }

  /* ── lucchetto ── */
  const ICONA_LUCCHETTO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="16" r="1"/><rect x="3" y="10" width="18" height="12" rx="2"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/></svg>';
  function lucchetto(stato) {
    S.dati = null;
    if (stato === 'unconfigured') {
      root().innerHTML = `<div class="kx-lock"><div class="kx-card">
        <span class="ico">${ICONA_LUCCHETTO}</span><h1>ANALYTICS</h1>
        <p class="kx-sub" style="margin-top:14px;line-height:1.6">Il codice di sicurezza non è configurato, quindi la sezione resta chiusa.
        Aggiungi la variabile d'ambiente <code>DASHBOARD_ANALYTICS_CODE</code> su Vercel e ridistribuisci il sito.</p></div></div>`;
      return;
    }
    root().innerHTML = `<div class="kx-lock"><form class="kx-card" id="kxCodeForm" autocomplete="off">
        <span class="ico">${ICONA_LUCCHETTO}</span><h1>ANALYTICS</h1>
        <p class="kx-sub" style="margin-top:12px">Sezione protetta: inserisci il codice di sicurezza.</p>
        <input name="code" type="password" inputmode="numeric" maxlength="12" required placeholder="••••••" aria-label="Codice di sicurezza">
        <p class="alert" id="kxCodeErr" role="alert" hidden></p>
        <button class="kx-btn red" type="submit">Sblocca</button>
        <p class="kx-note" style="margin-top:14px">Viene richiesto ogni volta che rientri nella sezione.</p>
      </form></div>`;
    const f = document.getElementById('kxCodeForm');
    f.code.focus();
    if (G()) G().fromTo(f, { y: 30, rotationX: 14, opacity: 0, transformPerspective: 900 }, { y: 0, rotationX: 0, opacity: 1, duration: 0.8, ease: 'power3.out', clearProps: 'all' });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const b = f.querySelector('button'); b.disabled = true; b.textContent = 'Verifica…';
      const err = document.getElementById('kxCodeErr'); err.hidden = true;
      try {
        const r = await call('analytics-unlock', { code: f.code.value });
        if (r.ok) { root().innerHTML = ''; return carica(); }
        err.textContent = r.data.error || 'Codice errato.'; err.hidden = false;
        f.code.value = ''; f.code.focus();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      b.disabled = false; b.textContent = 'Sblocca';
    });
  }

  /* ── grafici: montati dopo l'HTML, ridisegnati quando cambia la larghezza ── */
  let montaggi = [];
  let osservatori = [];
  let uid = 0;
  function grafico(classe, aria, disegno) {
    const id = `kxc${++uid}`;
    montaggi.push({ id, disegno });
    return `<div class="kx-chart ${classe || ''}" id="${id}" role="img" aria-label="${esc(aria)}"><div class="kx-tip"></div><div class="kx-svg"></div></div>`;
  }
  function monta() {
    for (const o of osservatori) o.disconnect();
    osservatori = [];
    for (const m of montaggi) {
      const el = document.getElementById(m.id);
      if (!el) continue;
      let ultimo = 0;
      const vai = (primo) => {
        const W = el.clientWidth;
        if (!W || W === ultimo) return;
        ultimo = W;
        m.disegno(el, W, primo);
      };
      vai(true);
      const ro = new ResizeObserver(() => vai(false));
      ro.observe(el);
      osservatori.push(ro);
    }
    montaggi = [];
  }
  const svgDi = (el) => el.querySelector('.kx-svg');
  function tip(el, html, x, y) {
    const t = el.querySelector('.kx-tip');
    t.innerHTML = html;
    const tw = t.offsetWidth;
    const th = t.offsetHeight;
    let tx = x + 16;
    if (tx + tw > el.clientWidth) tx = x - tw - 16;
    if (tx < 0) tx = Math.max(0, Math.min(el.clientWidth - tw, x - tw / 2));
    const ty = Math.max(-8, y - th - 14);
    if (G()) G().to(t, { x: tx, y: ty, opacity: 1, duration: 0.2, ease: 'power3.out', overwrite: true });
    else { t.style.transform = `translate(${tx}px,${ty}px)`; t.style.opacity = 1; }
  }
  function noTip(el) {
    const t = el.querySelector('.kx-tip');
    if (G()) G().to(t, { opacity: 0, duration: 0.15, overwrite: true });
    else t.style.opacity = 0;
  }
  const riga = (nome, valore, colore) => `<div class="t-row"><span>${colore ? `<i class="kx-sw" style="background:${colore}"></i>` : ''}${esc(nome)}</span><b>${valore}</b></div>`;

  /* Curva morbida che non va mai oltre i punti (monotona). */
  function curva(xs, ys) {
    const n = xs.length;
    if (!n) return '';
    if (n === 1) return `M${xs[0]},${ys[0]}`;
    const m = [];
    for (let i = 0; i < n - 1; i++) m.push((ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i] || 1));
    const t = new Array(n).fill(0);
    t[0] = m[0]; t[n - 1] = m[n - 2];
    for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
    let d = `M${xs[0].toFixed(1)},${ys[0].toFixed(1)}`;
    for (let i = 0; i < n - 1; i++) {
      const dx = (xs[i + 1] - xs[i]) / 3;
      d += `C${(xs[i] + dx).toFixed(1)},${(ys[i] + t[i] * dx).toFixed(1)} ${(xs[i + 1] - dx).toFixed(1)},${(ys[i + 1] - t[i + 1] * dx).toFixed(1)} ${xs[i + 1].toFixed(1)},${ys[i + 1].toFixed(1)}`;
    }
    return d;
  }
  function scalaTonda(max) {
    if (max <= 0) return { max: 1, step: 1 };
    const raw = max / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw) || 10 * p;
    return { max: Math.ceil(max / step) * step, step };
  }
  function etichette(n, larghezza, spazio = 64) {
    const stanno = Math.max(2, Math.floor(larghezza / spazio));
    const passo = Math.max(1, Math.ceil((n - 1) / (stanno - 1)));
    const out = [];
    for (let i = n - 1; i >= 0; i -= passo) out.unshift(i);
    return out;
  }
  function disegnaLinea(path, durata = 1.4, ritardo = 0) {
    const g = G();
    if (!g || !path) return;
    const L = path.getTotalLength();
    g.fromTo(path, { strokeDasharray: L, strokeDashoffset: L }, { strokeDashoffset: 0, duration: durata, delay: ritardo, ease: 'power2.inOut', clearProps: 'strokeDasharray,strokeDashoffset' });
  }
  const griglia = (ns, x1, x2, yOf) => Array.from({ length: Math.round(ns.max / ns.step) + 1 }, (_, k) => k * ns.step).map((v) =>
    `<line class="kx-gridline" x1="${x1}" x2="${x2}" y1="${Math.round(yOf(v)) + 0.5}" y2="${Math.round(yOf(v)) + 0.5}"/><text class="kx-tick" x="${x1 - 10}" y="${yOf(v) + 4}" text-anchor="end">${compatto(v)} €</text>`).join('');

  /* Incassi giorno per giorno, col periodo prima tratteggiato. */
  function lineaIncassi(giorni) {
    return grafico('', 'Incassi giorno per giorno confrontati con il periodo precedente. Usa le frecce per leggere i giorni.', (el, W, primo) => {
      el.tabIndex = 0;
      const H = 260;
      const pad = { l: 56, r: 18, t: 18, b: 30 };
      const n = giorni.length;
      const ns = scalaTonda(Math.max(...giorni.flatMap((g) => [g.totale, g.prima]), 1) * 1.08);
      const xs = giorni.map((_, i) => pad.l + ((W - pad.l - pad.r) * i) / Math.max(1, n - 1));
      const y = (v) => pad.t + (H - pad.t - pad.b) * (1 - v / ns.max);
      const d = curva(xs, giorni.map((g) => y(g.totale)));
      const dPrima = curva(xs, giorni.map((g) => y(g.prima)));
      const area = `${d}L${xs[n - 1]},${H - pad.b}L${xs[0]},${H - pad.b}Z`;
      const ult = giorni[n - 1];
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">
        <defs>
          <linearGradient id="${el.id}a" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${C.red}" stop-opacity=".28"/><stop offset="1" stop-color="${C.red}" stop-opacity="0"/></linearGradient>
          <clipPath id="${el.id}c"><rect class="clip" x="0" y="-20" width="${W + 20}" height="${H + 40}"/></clipPath>
          <filter id="${el.id}b" x="-10%" y="-50%" width="120%" height="200%"><feGaussianBlur stdDeviation="5"/></filter>
        </defs>
        ${griglia(ns, pad.l, W - pad.r, y)}
        ${etichette(n, W - pad.l - pad.r, 70).map((i) => `<text class="kx-tick" x="${xs[i]}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${giornoBreve(giorni[i].giorno)}</text>`).join('')}
        <g clip-path="url(#${el.id}c)">
          <path d="${area}" fill="url(#${el.id}a)"/>
          <path d="${dPrima}" fill="none" stroke="${C.prev}" stroke-width="1.5" stroke-dasharray="4 5" stroke-linecap="round"/>
        </g>
        <path class="alone" d="${d}" fill="none" stroke="${C.red}" stroke-width="8" opacity=".3" filter="url(#${el.id}b)"/>
        <path class="linea" d="${d}" fill="none" stroke="${C.redGlow}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        <circle class="kx-pulse" cx="${xs[n - 1]}" cy="${y(ult.totale)}" r="5" fill="none" stroke="${C.redGlow}" stroke-width="2"/>
        <circle cx="${xs[n - 1]}" cy="${y(ult.totale)}" r="5" fill="${C.redGlow}" stroke="${C.ink}" stroke-width="2"/>
        <g class="hov"></g>
        <rect class="hit" x="${pad.l - 10}" y="0" width="${Math.max(0, W - pad.l - pad.r + 20)}" height="${H}" fill="transparent"/>
      </svg>`;
      const s = svgDi(el).querySelector('svg');
      let hi = -1;
      const punta = (i) => {
        hi = i;
        const g = giorni[i];
        s.querySelector('.hov').innerHTML = `<line x1="${xs[i]}" x2="${xs[i]}" y1="${pad.t - 6}" y2="${H - pad.b}" stroke="${C.paper}" stroke-opacity=".3"/>
          <circle cx="${xs[i]}" cy="${y(g.prima)}" r="4" fill="${C.prev}" stroke="${C.ink}" stroke-width="2"/>
          <circle cx="${xs[i]}" cy="${y(g.totale)}" r="6" fill="${C.redGlow}" stroke="${C.ink}" stroke-width="2"/>`;
        tip(el, `<div class="t-head">${giornoLungo(g.giorno)}</div>
          <div class="t-row"><span><i class="kx-line-key"></i>Incassi</span><b>${euro(g.totale)}</b></div>
          <div class="t-row"><span><i class="kx-line-key prev"></i>${g.giornoPrima ? giornoBreve(g.giornoPrima) : 'Periodo prima'}</span><b>${euro(g.prima)}</b></div>
          ${riga('Ordini', intero(g.ordini))}`, xs[i], y(g.totale));
      };
      const via = () => { hi = -1; s.querySelector('.hov').innerHTML = ''; noTip(el); };
      const hit = s.querySelector('.hit');
      hit.addEventListener('pointermove', (e) => {
        const b = s.getBoundingClientRect();
        const i = Math.max(0, Math.min(n - 1, Math.round((e.clientX - b.left - pad.l) / ((W - pad.l - pad.r) / Math.max(1, n - 1)))));
        if (i !== hi) punta(i);
      });
      hit.addEventListener('pointerleave', via);
      el.onkeydown = (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        punta(Math.max(0, Math.min(n - 1, hi < 0 ? n - 1 : hi + (e.key === 'ArrowRight' ? 1 : -1))));
      };
      el.onblur = via;
      if (primo && G()) {
        disegnaLinea(s.querySelector('.linea'), 1.6);
        disegnaLinea(s.querySelector('.alone'), 1.6);
        G().fromTo(s.querySelector('.clip'), { attr: { width: 0 } }, { attr: { width: W + 20 }, duration: 1.6, ease: 'power2.inOut' });
      }
    });
  }

  /* Colonne 3D impilate per categoria. */
  function colonne3D(giorni) {
    return grafico('', 'Incassi per categoria, giorno per giorno, a colonne impilate', (el, W, primo) => {
      const H = 250;
      const pad = { l: 50, r: 18, t: 24, b: 28 };
      const n = giorni.length;
      const ns = scalaTonda(Math.max(...giorni.map((d) => d.totale), 1) * 1.04);
      const slot = (W - pad.l - pad.r) / Math.max(1, n);
      const bw = Math.max(3, Math.min(24, slot * 0.56));
      const dep = Math.max(2, Math.min(8, bw * 0.34));
      const sc = (v) => ((H - pad.t - pad.b) * v) / ns.max;
      const colonna = (d, j) => {
        const x = pad.l + slot * j + (slot - bw - dep) / 2;
        let base = H - pad.b;
        return `<g class="kx-col kx-mark" data-j="${j}">${CAT.map((c, k) => {
          const top = base - sc(d[c.k]);
          const bot = base - (k ? 1.5 : 0);
          const hh = bot - top;
          base = top;
          if (hh <= 0.5) return '';
          const lato = `${x + bw},${top} ${x + bw + dep},${top - dep} ${x + bw + dep},${bot - dep} ${x + bw},${bot}`;
          const cima = `${x},${top} ${x + dep},${top - dep} ${x + bw + dep},${top - dep} ${x + bw},${top}`;
          return `<rect x="${x}" y="${top}" width="${bw}" height="${hh}" fill="${c.colore}"/>
            <polygon points="${lato}" fill="${c.colore}"/><polygon points="${lato}" fill="#000" opacity=".3"/>
            <polygon points="${cima}" fill="${c.colore}"/><polygon points="${cima}" fill="#fff" opacity=".35"/>`;
        }).join('')}</g>`;
      };
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">
        ${griglia(ns, pad.l, W - pad.r, (v) => H - pad.b - sc(v))}
        <polygon points="${pad.l},${H - pad.b} ${pad.l + 8},${H - pad.b - 6} ${W - pad.r + 6},${H - pad.b - 6} ${W - pad.r - 2},${H - pad.b}" fill="rgba(242,239,233,.05)"/>
        <g class="cols">${giorni.map(colonna).join('')}</g>
        ${etichette(n, W - pad.l - pad.r, 60).map((i) => `<text class="kx-tick" x="${pad.l + slot * (i + 0.5)}" y="${H - 8}" text-anchor="middle">${giornoBreve(giorni[i].giorno)}</text>`).join('')}
        ${giorni.map((d, j) => `<rect class="hit" data-j="${j}" x="${pad.l + slot * j}" y="${pad.t - 10}" width="${slot}" height="${H - pad.t - pad.b + 10}" fill="transparent"/>`).join('')}
      </svg>`;
      const s = svgDi(el).querySelector('svg');
      const cols = s.querySelector('.cols');
      s.querySelectorAll('.hit').forEach((r) => {
        const j = Number(r.dataset.j);
        const d = giorni[j];
        r.addEventListener('pointerenter', () => {
          cols.classList.add('kx-dim');
          cols.querySelectorAll('.kx-col').forEach((c) => c.classList.toggle('on', Number(c.dataset.j) === j));
          tip(el, `<div class="t-head">${giornoLungo(d.giorno)}</div>${CAT.slice().reverse().map((c) => riga(c.nome, euro(d[c.k]), c.colore)).join('')}<div class="t-row t-tot"><span>Totale</span><b>${euro(d.totale)}</b></div>`,
            pad.l + slot * (j + 0.5), H - pad.b - sc(d.totale));
        });
        r.addEventListener('pointerleave', () => { cols.classList.remove('kx-dim'); noTip(el); });
      });
      if (primo && G()) G().fromTo(s.querySelectorAll('.kx-col'), { scaleY: 0, transformOrigin: '50% 100%' }, { scaleY: 1, duration: 0.7, ease: 'back.out(1.5)', stagger: n > 20 ? 0.015 : 0.05 });
    });
  }

  /* Imbuto degli ordini. */
  function imbuto(fasi) {
    return grafico('', fasi.map((f) => `${f.nome}: ${f.valore}`).join(', '), (el, W, primo) => {
      const ROW = 62;
      const H = fasi.length * ROW;
      const max = Math.max(fasi[0] ? fasi[0].valore : 0, 1);
      const dep = 7;
      const bh = 22;
      const barMax = Math.max(20, W - 70 - dep);
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">${fasi.map((f, i) => {
        const top = i * ROW + 6;
        const y = top + 26;
        const w = Math.max(4, (barMax * f.valore) / max);
        const op = [1, 0.8, 0.62, 0.5][i] || 0.5;
        const nota = i === 0 ? 'tutti' : fasi[i - 1].valore > 0 ? `${Math.round((f.valore / fasi[i - 1].valore) * 100)}% della fase prima` : '—';
        return `<text x="0" y="${top + 12}" font-size="13" font-weight="600" fill="${C.paper}">${esc(f.nome)}</text>
          <text class="kx-tick" x="${W}" y="${top + 12}" text-anchor="end">${nota}</text>
          <g class="fbar" opacity="${op}">
            <rect x="0" y="${y}" width="${w}" height="${bh}" fill="${C.red}"/>
            <polygon points="0,${y} ${dep},${y - dep} ${w + dep},${y - dep} ${w},${y}" fill="${C.red}"/>
            <polygon points="0,${y} ${dep},${y - dep} ${w + dep},${y - dep} ${w},${y}" fill="#fff" opacity=".4"/>
            <polygon points="${w},${y} ${w + dep},${y - dep} ${w + dep},${y + bh - dep} ${w},${y + bh}" fill="${C.redDeep}"/>
          </g>
          <text x="${w + dep + 8}" y="${y + bh / 2 + 4}" font-size="12" font-weight="700" fill="${C.paper}">${intero(f.valore)}</text>`;
      }).join('')}</svg>`;
      if (primo && G()) G().fromTo(svgDi(el).querySelectorAll('.fbar'), { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 1, ease: 'power4.out', stagger: 0.12 });
    });
  }

  /* Ciambella 3D. */
  function ciambella(fette, centro) {
    return grafico('', fette.map((f) => `${f.nome}: ${euro(f.valore)}`).join(', '), (el, W, primo) => {
      const tot = fette.reduce((s, f) => s + f.valore, 0);
      const wide = W >= 420;
      const R = wide ? Math.min(96, W * 0.22) : Math.min(92, W / 2 - 20);
      const r0 = R * 0.6;
      const depth = 9;
      const cx = wide ? R + 10 : W / 2;
      const cy = R + 10;
      const rowsH = fette.length * 32;
      const H = wide ? Math.max(2 * R + depth + 24, rowsH + 10) : 2 * R + depth + 30 + rowsH;
      const P = (r, a) => [cx + r * Math.sin(a), cy - r * Math.cos(a)];
      const arco = (r1, rr0, a0, a1, oy = 0) => {
        if (a1 - a0 < 0.001) return '';
        const L = a1 - a0 > Math.PI ? 1 : 0;
        const [x0, y0] = P(r1, a0); const [x1, y1] = P(r1, a1); const [x2, y2] = P(rr0, a1); const [x3, y3] = P(rr0, a0);
        return `M${x0},${y0 + oy}A${r1},${r1} 0 ${L} 1 ${x1},${y1 + oy}L${x2},${y2 + oy}A${rr0},${rr0} 0 ${L} 0 ${x3},${y3 + oy}Z`;
      };
      const lx = wide ? 2 * R + 44 : 4;
      const ly0 = wide ? cy - rowsH / 2 + 10 : 2 * R + depth + 40;
      const disegna = (p) => {
        let a = 0;
        const archi = fette.map((f) => {
          const span = tot > 0 ? (f.valore / tot) * Math.PI * 2 * p : 0;
          const a0 = a + 0.012;
          const a1 = Math.max(a0, a + span - 0.012);
          const out = { ...f, a0, a1, mid: a + span / 2 };
          a += span;
          return out;
        });
        const g = svgDi(el).querySelector('.fette');
        g.innerHTML = tot === 0
          ? `<circle cx="${cx}" cy="${cy}" r="${(R + r0) / 2}" fill="none" stroke="${C.grid}" stroke-width="${R - r0}"/>`
          : archi.map((s, i) => `<g class="kx-mark" data-i="${i}"><path d="${arco(R, r0, s.a0, s.a1, depth)}" fill="${s.colore}"/><path d="${arco(R, r0, s.a0, s.a1, depth)}" fill="#000" opacity=".35"/>
              <path class="top" data-i="${i}" d="${arco(R, r0, s.a0, s.a1)}" fill="${s.colore}" style="transition:transform .3s ease" data-mid="${s.mid}"/></g>`).join('');
      };
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true"><g class="fette"></g>
        <text x="${cx}" y="${cy + 4}" text-anchor="middle" fill="${C.paper}" style="font:400 24px var(--kx-display)">${esc(centro)}</text>
        <text x="${cx}" y="${cy + 22}" text-anchor="middle" class="kx-tick">incassati</text>
        ${fette.map((f, i) => {
          const y = ly0 + i * 32;
          return `<g class="kx-mark leg" data-i="${i}"><rect x="${lx}" y="${y - 9}" width="10" height="10" rx="3" fill="${f.colore}"/>
            <text x="${lx + 20}" y="${y}" font-size="13" font-weight="600" fill="${C.paper}">${esc(f.nome)}</text>
            <text x="${W - 2}" y="${y}" text-anchor="end" font-size="12" fill="${C.dim}">${tot > 0 ? `${Math.round((f.valore / tot) * 100)}% · ${euroTondo(f.valore)}` : '—'}</text></g>`;
        }).join('')}</svg>`;
      const s = svgDi(el).querySelector('svg');
      const evidenzia = (i) => {
        s.classList.toggle('kx-dim', i >= 0);
        s.querySelectorAll('.kx-mark').forEach((m) => m.classList.toggle('on', Number(m.dataset.i) === i));
        s.querySelectorAll('.top').forEach((p) => {
          const mid = Number(p.dataset.mid);
          p.setAttribute('transform', Number(p.dataset.i) === i ? `translate(${Math.sin(mid) * 6} ${-Math.cos(mid) * 6})` : '');
        });
      };
      s.addEventListener('pointerover', (e) => {
        const m = e.target.closest('[data-i]');
        if (!m) return;
        const i = Number(m.dataset.i);
        evidenzia(i);
        const f = fette[i];
        if (e.target.classList.contains('top') && tot > 0) {
          const [tx, ty] = P(R, Number(e.target.dataset.mid));
          tip(el, `<div class="t-head">${esc(f.nome)}</div>${riga('Incassi', euro(f.valore))}${riga('Quota', `${Math.round((f.valore / tot) * 100)}%`)}${f.nota ? `<div class="t-row"><span>${esc(f.nota)}</span></div>` : ''}`, tx, ty);
        }
      });
      s.addEventListener('pointerleave', () => { evidenzia(-1); noTip(el); });
      if (primo && G() && tot > 0) {
        const st = { p: 0 };
        G().to(st, { p: 1, duration: 1.3, ease: 'power3.inOut', onUpdate: () => disegna(st.p) });
      } else disegna(1);
    });
  }

  /* Quadrante dell'obiettivo del mese. */
  function quadrante(valore, obiettivo) {
    const pct = obiettivo > 0 ? valore / obiettivo : 0;
    const cx = 110; const cy = 108; const R = 84; const SW = 18; const A0 = -135; const A1 = 135;
    const pt = (r, deg) => { const a = (deg * Math.PI) / 180; return [cx + r * Math.sin(a), cy - r * Math.cos(a)]; };
    const arcD = (r, d0, d1, oy = 0) => { const [x0, y0] = pt(r, d0); const [x1, y1] = pt(r, d1); return `M${x0},${y0 + oy}A${r},${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1},${y1 + oy}`; };
    const fine = A0 + (A1 - A0) * Math.min(1, Math.max(0.0001, pct));
    const [ex0, ey0] = pt(R, A0);
    const [ex1, ey1] = pt(R, A1);
    return `<svg class="kx-gauge" viewBox="0 0 220 196" width="220" height="196" role="img" aria-label="${Math.round(pct * 100)}% dell'obiettivo del mese" data-pct="${pct}">
      <path d="${arcD(R, A0, A1, 6)}" fill="none" stroke-width="${SW}" stroke-linecap="round" stroke="${C.red}" opacity=".1"/>
      <path d="${arcD(R, A0, A1)}" fill="none" stroke-width="${SW}" stroke-linecap="round" stroke="${C.paper}" opacity=".08"/>
      <g class="archi">
        <path d="${arcD(R, A0, fine, 6)}" fill="none" stroke-width="${SW}" stroke-linecap="round" stroke="${C.redDeep}"/>
        <path d="${arcD(R, A0, fine)}" fill="none" stroke-width="${SW}" stroke-linecap="round" stroke="${pct >= 1 ? C.gold : C.red}"/>
        <path d="${arcD(R + 5, A0, fine)}" fill="none" stroke-width="3" stroke-linecap="round" stroke="#fff" opacity=".45"/>
      </g>
      <text x="${ex0}" y="${ey0 + 28}" text-anchor="middle" class="kx-tick">0 €</text>
      <text x="${ex1}" y="${ey1 + 28}" text-anchor="middle" class="kx-tick">${compatto(obiettivo)} €</text>
      <text class="big" x="${cx}" y="${cy + 10}" text-anchor="middle" fill="${C.paper}" style="font:400 38px var(--kx-display)">${Math.round(pct * 100)}%</text>
      <text x="${cx}" y="${cy + 32}" text-anchor="middle" class="kx-tick">dell'obiettivo</text>
    </svg>`;
  }
  function animaQuadranti() {
    for (const s of root().querySelectorAll('.kx-gauge')) {
      if (!G()) continue;
      const pct = Number(s.dataset.pct);
      s.querySelectorAll('.archi path').forEach((p) => disegnaLinea(p, 1.6, 0.3));
      const big = s.querySelector('.big');
      const st = { v: 0 };
      G().to(st, { v: pct * 100, duration: 1.6, delay: 0.3, ease: 'power3.inOut', onUpdate: () => { big.textContent = `${Math.round(st.v)}%`; } });
    }
  }

  /* Flusso a tre colonne. */
  function sankey(flussi, colonne, colori) {
    return grafico('', 'Percorso degli ordini: cosa hanno comprato, come li ricevono, a che punto sono', (el, W, primo) => {
      const narrow = W < 560;
      const H = narrow ? 380 : 330;
      const NW = 12; const PAD = 12; const top = 24;
      const nodi = [];
      const add = (id, v) => {
        const [c, ...rest] = id.split(':');
        const n = nodi.find((x) => x.id === id);
        if (n) n.v += v; else nodi.push({ id, col: Number(c), nome: rest.join(':'), v });
      };
      for (const f of flussi) { if (f.da.startsWith('0:')) add(f.da, f.ordini); add(f.a, f.ordini); }
      const tot = nodi.filter((n) => n.col === 0).reduce((s, n) => s + n.v, 0) || 1;
      const xs = [0, (W - NW) / 2, W - NW];
      const pos = new Map();
      const k = Math.min(...[0, 1, 2].map((c) => (H - top - PAD * Math.max(0, nodi.filter((n) => n.col === c).length - 1) - 6) / tot));
      [0, 1, 2].forEach((c) => {
        const col = nodi.filter((n) => n.col === c).sort((a, b) => b.v - a.v);
        const colH = col.reduce((s, n) => s + n.v * k, 0) + PAD * Math.max(0, col.length - 1);
        let y = top + (H - top - colH) / 2;
        col.forEach((n) => { pos.set(n.id, { x: xs[c], y, h: n.v * k, out: y, inn: y }); y += n.v * k + PAD; });
      });
      const links = flussi.slice().sort((a, b) => (pos.get(a.a) || {}).y - (pos.get(b.a) || {}).y).map((f) => {
        const A = pos.get(f.da); const B = pos.get(f.a);
        if (!A || !B) return null;
        const w = Math.max(1, f.ordini * k);
        const y0 = A.out; A.out += w;
        const y1 = B.inn; B.inn += w;
        const a = A.x + NW; const b = B.x; const m = (a + b) / 2;
        return { ...f, d: `M${a},${y0}C${m},${y0} ${m},${y1} ${b},${y1}L${b},${y1 + w}C${m},${y1 + w} ${m},${y0 + w} ${a},${y0 + w}Z`, colore: (f.da.startsWith('0:') ? colori[f.da] : colori[f.a]) || C.paper };
      }).filter(Boolean);
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">
        <defs><clipPath id="${el.id}k"><rect class="clip" x="0" y="-10" width="${W + 10}" height="${H + 20}"/></clipPath></defs>
        ${colonne.map((c, i) => `<text class="kx-tick" x="${i === 0 ? 0 : i === 1 ? W / 2 : W}" y="10" text-anchor="${i === 0 ? 'start' : i === 1 ? 'middle' : 'end'}" style="text-transform:uppercase;letter-spacing:.06em">${esc(c)}</text>`).join('')}
        <g clip-path="url(#${el.id}k)">${links.map((l, i) => `<path class="lk" data-i="${i}" d="${l.d}" fill="${l.colore}" opacity=".32" style="transition:opacity .25s ease"/>`).join('')}</g>
        ${nodi.map((n) => {
          const p = pos.get(n.id);
          const sx = n.col === 2;
          const tx = sx ? p.x - 8 : p.x + NW + 8;
          return `<g class="nd" data-id="${esc(n.id)}" style="transition:opacity .25s ease"><rect x="${p.x}" y="${p.y}" width="${NW}" height="${Math.max(1.5, p.h)}" rx="4" fill="${colori[n.id] || C.dim}"/>
            <text x="${tx}" y="${p.y + p.h / 2 + (narrow ? -2 : 4)}" text-anchor="${sx ? 'end' : 'start'}" font-size="12.5" font-weight="600" fill="${C.paper}" style="paint-order:stroke;stroke:${C.ink};stroke-width:4;stroke-linejoin:round">${esc(n.nome)}${narrow ? `<tspan x="${tx}" dy="14" fill="${C.dim}">${intero(n.v)}</tspan>` : `<tspan fill="${C.dim}"> ${intero(n.v)}</tspan>`}</text></g>`;
        }).join('')}
      </svg>`;
      const s = svgDi(el).querySelector('svg');
      const evidenzia = (on) => {
        s.querySelectorAll('.lk').forEach((p) => {
          const l = links[Number(p.dataset.i)];
          const legato = on !== null && (l.da === on || l.a === on || `${l.da}→${l.a}` === on);
          p.setAttribute('opacity', on === null ? '.32' : legato ? '.75' : '.08');
        });
        s.querySelectorAll('.nd').forEach((g) => { g.style.opacity = on === null || on === g.dataset.id || on.includes(g.dataset.id) ? 1 : 0.45; });
      };
      s.querySelectorAll('.lk').forEach((p) => {
        const l = links[Number(p.dataset.i)];
        p.addEventListener('pointermove', (e) => {
          evidenzia(`${l.da}→${l.a}`);
          const b = el.getBoundingClientRect();
          const sorg = nodi.find((n) => n.id === l.da);
          tip(el, `<div class="t-head">${esc(sorg.nome)} → ${esc(l.a.split(':').slice(1).join(':'))}</div>${riga('Ordini', intero(l.ordini))}${riga(`Su ${sorg.nome}`, `${Math.round((l.ordini / sorg.v) * 100)}%`)}`, e.clientX - b.left, e.clientY - b.top);
        });
        p.addEventListener('pointerleave', () => { evidenzia(null); noTip(el); });
      });
      s.querySelectorAll('.nd').forEach((g) => {
        g.addEventListener('pointerenter', () => evidenzia(g.dataset.id));
        g.addEventListener('pointerleave', () => evidenzia(null));
      });
      if (primo && G()) G().fromTo(s.querySelector('.clip'), { attr: { width: 0 } }, { attr: { width: W + 10 }, duration: 1.6, ease: 'power2.inOut' });
    });
  }

  /* Mappa delle province. I confini sono già proiettati (assets/geo). */
  let geoPromessa = null;
  const geo = () => (geoPromessa = geoPromessa || fetch('/assets/geo/province-italia.json').then((r) => { if (!r.ok) throw new Error('mappa'); return r.json(); }));
  const ALIAS = { CI: 'SU', VS: 'SU' };
  const GRADINI = ['#3a1117', C.redDeep, '#b81a31', C.red, C.redGlow];
  const VUOTA = 'rgba(242,239,233,.06)';
  function mappaProvince(province) {
    const perSigla = new Map(province.map((p) => [p.sigla, p]));
    const max = Math.max(1, ...province.map((p) => p.ordini));
    const gradino = (n) => (n <= 0 ? -1 : Math.min(4, Math.floor((n / max) * 5 - 1e-9)));
    return grafico('', `Mappa degli ordini per provincia: ${province.slice(0, 5).map((p) => `${p.nome} ${p.ordini}`).join(', ')}`, (el, W, primo) => {
      svgDi(el).innerHTML = `<div class="kx-empty">Carico la mappa…</div>`;
      geo().then((g) => {
        const H = Math.min(560, (W * g.h) / g.w);
        svgDi(el).innerHTML = `<svg viewBox="0 0 ${g.w} ${g.h}" width="${W}" height="${H}" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${g.province.map((p) => {
          const sigla = ALIAS[p.s] || p.s;
          const d = perSigla.get(sigla);
          const gr = gradino(d ? d.ordini : 0);
          return `<path class="kx-province" data-s="${sigla}" data-n="${esc(p.n)}" d="${p.d}" fill="${gr < 0 ? VUOTA : GRADINI[gr]}"/>`;
        }).join('')}</svg>
        <div class="kx-legend" style="margin-top:8px;align-items:center" aria-hidden="true">
          <span><i class="kx-sw" style="background:${VUOTA}"></i>nessun ordine</span>
          <span>poche ${GRADINI.map((c) => `<i class="kx-sw" style="background:${c};margin:0 2px"></i>`).join('')} molte (max ${intero(max)})</span>
        </div>
        <p class="kx-note" style="margin-top:4px;font-size:11px">Confini: ${esc(g.fonte)}.</p>`;
        const s = svgDi(el).querySelector('svg');
        s.addEventListener('pointermove', (e) => {
          const p = e.target.closest('.kx-province');
          if (!p) return;
          s.querySelectorAll('.kx-province.hot').forEach((x) => x.classList.remove('hot'));
          s.querySelectorAll(`.kx-province[data-s="${p.dataset.s}"]`).forEach((x) => x.classList.add('hot'));
          const d = perSigla.get(p.dataset.s);
          const b = el.getBoundingClientRect();
          tip(el, `<div class="t-head">${esc(d ? d.nome : p.dataset.n)} (${esc(p.dataset.s)})</div>${d ? riga('Ordini', intero(d.ordini)) + riga('Incassi', euro(d.incassi)) : '<div class="t-row"><span>Nessun ordine nel periodo</span></div>'}`, e.clientX - b.left, e.clientY - b.top);
        });
        s.addEventListener('pointerleave', () => { s.querySelectorAll('.kx-province.hot').forEach((x) => x.classList.remove('hot')); noTip(el); });
        if (primo && G()) G().fromTo(s.querySelectorAll('.kx-province'), { opacity: 0 }, { opacity: 1, duration: 0.6, ease: 'power2.out', stagger: { amount: 0.8 } });
      }).catch(() => {
        svgDi(el).innerHTML = `<div class="kx-empty">Non riesco a caricare i confini delle province: la classifica qui accanto ha comunque tutti i numeri.</div>`;
      });
    });
  }

  /* Andamento della panoramica: colonne, una serie. */
  function colonneAndamento(punti) {
    return grafico('', `Incassi nel tempo: ${punti.filter((p) => p.shop > 0).length} intervalli con incassi`, (el, W, primo) => {
      const H = 220;
      const pad = { l: 50, r: 8, t: 14, b: 26 };
      const n = punti.length;
      const ns = scalaTonda(Math.max(...punti.map((p) => p.shop), 1) * 1.04);
      const slot = (W - pad.l - pad.r) / Math.max(1, n);
      const bw = Math.max(2, Math.min(24, slot - 4));
      const sc = (v) => ((H - pad.t - pad.b) * v) / ns.max;
      const r = 4;
      const barra = (p, j) => {
        const h = sc(p.shop);
        if (h <= 0) return '';
        const x = pad.l + slot * j + (slot - bw) / 2;
        const y = H - pad.b - h;
        const rr = Math.min(r, h, bw / 2);
        // Solo l'estremità in alto è arrotondata: la base poggia dritta sull'asse.
        return `<path class="bar kx-mark" data-j="${j}" d="M${x},${H - pad.b}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + bw - rr}Q${x + bw},${y} ${x + bw},${y + rr}V${H - pad.b}Z" fill="${C.red}"/>`;
      };
      svgDi(el).innerHTML = `<svg width="${W}" height="${H}" aria-hidden="true">
        ${griglia(ns, pad.l, W - pad.r, (v) => H - pad.b - sc(v))}
        <g class="bars">${punti.map(barra).join('')}</g>
        ${etichette(n, W - pad.l - pad.r, 56).map((i) => `<text class="kx-tick" x="${pad.l + slot * (i + 0.5)}" y="${H - 6}" text-anchor="middle">${esc(punti[i].label)}</text>`).join('')}
        ${punti.map((p, j) => `<rect class="hit" data-j="${j}" x="${pad.l + slot * j}" y="${pad.t}" width="${slot}" height="${H - pad.t - pad.b}" fill="transparent"/>`).join('')}
      </svg>`;
      const s = svgDi(el).querySelector('svg');
      const bars = s.querySelector('.bars');
      s.querySelectorAll('.hit').forEach((h) => {
        const j = Number(h.dataset.j);
        h.addEventListener('pointerenter', () => {
          bars.classList.add('kx-dim');
          bars.querySelectorAll('.bar').forEach((b) => b.classList.toggle('on', Number(b.dataset.j) === j));
          tip(el, `<div class="t-head">${esc(punti[j].label)}</div>${riga('Incassi', euro(punti[j].shop), C.red)}`, pad.l + slot * (j + 0.5), H - pad.b - sc(punti[j].shop));
        });
        h.addEventListener('pointerleave', () => { bars.classList.remove('kx-dim'); noTip(el); });
      });
      if (primo && G()) G().fromTo(s.querySelectorAll('.bar'), { scaleY: 0, transformOrigin: '50% 100%' }, { scaleY: 1, duration: 0.6, ease: 'power3.out', stagger: n > 20 ? 0.012 : 0.04 });
    });
  }

  /* Linea piccola nei riquadri. */
  function sparkline(valori, colore = C.red) {
    return grafico('kx-sparkbox', 'andamento', (el, W, primo) => {
      el.removeAttribute('role'); el.setAttribute('aria-hidden', 'true'); el.style.marginTop = '0';
      const H = 34;
      const lo = Math.min(...valori, 0); const hi = Math.max(...valori, 1);
      const xs = valori.map((_, i) => 2 + ((W - 8) * i) / Math.max(1, valori.length - 1));
      const ys = valori.map((v) => 4 + (H - 8) * (1 - (v - lo) / (hi - lo || 1)));
      svgDi(el).innerHTML = `<svg class="kx-spark" viewBox="0 0 ${W} ${H}"><path d="${curva(xs, ys)}" fill="none" stroke="${colore}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="${xs[xs.length - 1]}" cy="${ys[ys.length - 1]}" r="3.5" fill="${colore}" stroke="${C.ink}" stroke-width="2"/></svg>`;
      if (primo) disegnaLinea(svgDi(el).querySelector('path'), 1.1, 0.3);
    });
  }

  /* ── mattoni ── */
  const titolo = (t, sotto, destra = '') => `<div class="kx-titolo"><div><h2 class="kx-h2">${esc(t)}</h2>${sotto ? `<p class="kx-sub">${esc(sotto)}</p>` : ''}</div>${destra}</div>`;
  const legenda = (voci) => `<div class="kx-legend" aria-hidden="true">${voci.map((v) => `<span><i class="kx-sw" style="background:${v.colore}"></i>${esc(v.nome)}</span>`).join('')}</div>`;
  const card = (contenuto, { label = '', classe = '', tilt = 1.5, ritardo = 0 } = {}) =>
    `<section class="kx-card ${classe}" aria-label="${esc(label)}" data-tilt="${tilt}" data-ritardo="${ritardo}">${contenuto}</section>`;
  const conta = (v, f) => `<span data-count="${v}" data-f="${f}">${F[f](v)}</span>`;
  function delta(ora, prima, { salitaBuona = true, f = 'euro' } = {}) {
    const diff = Math.round((ora - prima) * 100) / 100;
    if (!diff) return '<span class="kx-delta"><span class="vs">uguale al periodo prima</span></span>';
    const buono = diff > 0 === salitaBuona;
    const pct = prima > 0 ? ` (${diff > 0 ? '+' : '−'}${Math.round((Math.abs(diff) / prima) * 100)}%)` : '';
    const freccia = diff > 0 ? '<path d="M3 8.5 8.5 3M4 3h4.5v4.5"/>' : '<path d="M3 3.5 8.5 9M8.5 4.5V9H4"/>';
    return `<span class="kx-delta ${buono ? 'good' : 'bad'}"><svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">${freccia}</svg>${diff > 0 ? '+' : '−'}${F[f](Math.abs(diff))}${pct} <span class="vs">vs periodo prima</span></span>`;
  }
  function tile({ label, value, f = 'euro', testo = null, prima, salitaBuona = true, serie, nota, ritardo = 0 }) {
    return card(`<p class="kx-label">${esc(label)}</p>
      <p class="kx-value">${testo !== null ? esc(testo) : conta(value, f)}</p>
      ${prima !== undefined ? delta(value, prima, { salitaBuona, f }) : ''}
      ${nota ? `<p class="kx-tile-note">${esc(nota)}</p>` : ''}
      ${serie && serie.length > 1 ? sparkline(serie) : ''}`, { label, classe: 'tile', tilt: 5, ritardo });
  }
  const mini = (l, v, s = '', extra = '') => `<div class="kx-mini" ${extra}><p class="l">${esc(l)}</p><p class="v">${v}</p>${s ? `<p class="s">${esc(s)}</p>` : ''}</div>`;
  function tabellaDati(intestazioni, righe) {
    return `<details class="kx-twin"><summary>Mostra i dati</summary><div class="scroll"><table><thead><tr>${intestazioni.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${righe.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
  }
  function barre(dati, formato = (v) => v) {
    const max = Math.max(1, ...dati.map((d) => d.value));
    if (!dati.length) return '<p class="kx-empty" style="padding:20px 0">Nessun dato nel periodo.</p>';
    return `<div class="kx-bars">${dati.map((d) => `<div class="kx-bar"><span class="n" title="${esc(d.label)}">${esc(d.label)}</span><span class="t"><i style="width:${Math.max(4, (d.value / max) * 100)}%"></i></span><span class="v">${formato(d.value)}</span></div>`).join('')}</div>`;
  }

  /* ── intestazione, schede e filtri ── */
  function testata() {
    const tabs = VISTE.map((x) => {
      const q = A_GIORNI.has(x.v) ? { r: range() } : x.v === 'panoramica' ? { period: periodo() } : {};
      return `<a href="${hrefVista(x.v, q)}" data-key="${x.v}"${x.v === S.vista ? ' aria-current="page"' : ''}>${x.label}</a>`;
    }).join('');
    let filtro = '';
    if (A_GIORNI.has(S.vista)) {
      filtro = `<div class="kx-row"><div class="kx-seg glass" role="group" aria-label="Periodo" data-pill="r"><span class="kx-pill" aria-hidden="true"></span>
        ${RANGES.map((r) => `<button type="button" data-key="${r}" data-r="${r}" aria-pressed="${r === range()}">${r} giorni</button>`).join('')}</div>
        <span class="kx-caps">Ultimi ${range()} giorni, oggi compreso</span></div>`;
    } else if (S.vista === 'panoramica') {
      filtro = `<div class="kx-row"><div class="kx-seg glass" role="group" aria-label="Periodo" data-pill="period"><span class="kx-pill" aria-hidden="true"></span>
        ${PERIODI.map(([k, l]) => `<button type="button" data-key="${k}" data-period="${k}" aria-pressed="${k === periodo()}">${l}</button>`).join('')}</div>
        <span class="kx-caps">Periodo: ${esc(PERIODI.find(([k]) => k === periodo())[1])}</span></div>`;
    } else filtro = '<div style="height:22px"></div>';
    return `<div class="kx-head"><div><h1 class="kx-h1">Analytics</h1><p class="kx-sub">Lo shop IkariTokyo in numeri: incassi, clienti, prodotti.</p></div>
        <button class="kx-btn lock" type="button" data-kx="blocca" title="Richiudi la sezione: per rientrare servirà di nuovo il codice">${ICONA_LUCCHETTO}Blocca</button></div>
      <nav class="kx-tabs glass" aria-label="Viste degli Analytics" data-pill="vista"><span class="kx-pill" aria-hidden="true"></span>${tabs}</nav>
      ${filtro}`;
  }

  function glossario() {
    return `<details class="kx-gloss"><summary>Come si leggono questi numeri</summary><dl>
      <div><dt>Incassi: </dt><dd>quanto hanno pagato i clienti nel periodo, spedizione compresa e sconti già tolti, nel giorno del pagamento. Ikari addebita subito alla cassa: non ci sono ordini in attesa di conferma.</dd></div>
      <div><dt>Rimborsi: </dt><dd>denaro restituito nel periodo, nel giorno del rimborso su Stripe (rimborsi interi e parziali).</dd></div>
      <div><dt>Ricavi: </dt><dd>incassi meno rimborsi. IVA inclusa, commissioni di Stripe non tolte.</dd></div>
      <div><dt>Scontrino medio: </dt><dd>incassi diviso ordini.</dd></div>
      <div><dt>Giorni: </dt><dd>quelli di Roma. Un ordine delle 00:30 è del giorno che inizia, anche se in UTC è ancora il giorno prima.</dd></div>
    </dl></details>`;
  }

  /* ── viste ── */
  function vistaPanoramica(d) {
    const tr = d.transazioni;
    return `<div class="kx-g4">
        ${tile({ label: `Incassi · ${d.periodLabel}`, value: d.incassi, nota: `${d.ordini} ${d.ordini === 1 ? 'ordine' : 'ordini'} pagati` })}
        ${tile({ label: 'Rimborsi', value: d.rimborsi, nota: 'restituiti nel periodo', ritardo: 0.07 })}
        ${tile({ label: 'Ricavi', value: d.ricavi, nota: 'incassi meno rimborsi', ritardo: 0.14 })}
        ${tile({ label: 'Ordini', value: d.ordini, f: 'intero', nota: `scontrino medio ${euro(d.valoreMedio)}`, ritardo: 0.21 })}
      </div>
      <div class="kx-g4" style="margin-top:12px">
        <a class="kx-mini hot" href="#ordini"><p class="l">Da spedire adesso</p><p class="v">${intero(d.daSpedire.ordini)} ${d.daSpedire.ordini === 1 ? 'ordine' : 'ordini'}</p><p class="s">${euro(d.daSpedire.importo)} · apri gli ordini</p></a>
        ${mini('Di cui spedizione', euro(d.spedizioni))}
        ${mini('Sconti concessi', euro(d.sconti), 'codici sconto usati alla cassa')}
        ${mini('Pezzi venduti', intero(d.pezzi))}
      </div>
      <p class="kx-note">Gli importi sono quelli pagati dal cliente, spedizione e IVA incluse: le commissioni di Stripe non sono tolte. "Da spedire" è la situazione di adesso, non del periodo.</p>
      <div style="margin-top:22px">${card(`${titolo('Andamento degli incassi', `Shop · ${d.periodLabel} · per giorno di pagamento`)}
        ${d.trend.every((p) => !p.shop) ? '<p class="kx-empty">Nessun incasso nel periodo.</p>' : colonneAndamento(d.trend)}
        ${tabellaDati(['Periodo', 'Incassi'], d.trend.map((p) => [esc(p.label), euro(p.shop)]))}`, { label: 'Andamento degli incassi', ritardo: 0.1 })}</div>
      <div class="kx-g2" style="margin-top:16px">
        ${card(`${titolo('Prodotti più venduti', 'Pezzi venduti nel periodo')}${barre(d.top, (v) => `${v} pz`)}`, { label: 'Prodotti più venduti', ritardo: 0.15 })}
        ${card(`${titolo('Transazioni', `Ordini pagati o rimborsati nel periodo, dal più recente${tr.length >= 200 ? ' (primi 200)' : ''}`)}
          ${tr.length ? `<div class="kx-scroll" style="max-height:360px"><table class="kx-table"><thead><tr><th>Ordine</th><th>Del</th><th>Cliente</th><th>Stato</th><th class="r">Totale</th><th class="r">Rimborsato</th></tr></thead><tbody>
          ${tr.map((t) => `<tr><td><button class="kx-link" type="button" data-cerca="${esc(t.numero)}" title="Apri negli ordini">#${esc(t.numero)}</button></td><td class="dim" style="white-space:nowrap">${dataOra(t.ms)}</td><td>${esc(t.cliente || '—')}</td><td>${esc(t.stato)}</td><td class="r">${euro(t.totale)}</td><td class="r dim">${t.rimborsato ? euro(t.rimborsato) : '—'}</td></tr>`).join('')}
          </tbody></table></div>` : '<p class="kx-empty">Nessuna transazione nel periodo.</p>'}`, { label: 'Transazioni', tilt: 0, ritardo: 0.2 })}
      </div>`;
  }

  function vistaIncassi(d) {
    const k = d.kpi;
    const migliore = d.giorni.reduce((a, b) => (b.totale > a.totale ? b : a), d.giorni[0]);
    const vs = `${d.range} giorni prima`;
    const m = d.mese;
    return `<div class="kx-stack">
      <div class="kx-g4">
        ${tile({ label: `Incassi · ultimi ${d.range} giorni`, value: k.incassi, prima: k.incassiPrima, serie: d.giorni.map((g) => g.totale) })}
        ${tile({ label: 'Ordini', value: k.ordini, f: 'intero', prima: k.ordiniPrima, serie: d.giorni.map((g) => g.ordini), nota: 'ordini pagati', ritardo: 0.07 })}
        ${tile({ label: 'Scontrino medio', value: k.scontrino, prima: k.scontrinoPrima, ritardo: 0.14 })}
        ${tile({ label: 'Rimborsi', value: k.rimborsi, prima: k.rimborsiPrima, salitaBuona: false, ritardo: 0.21 })}
      </div>
      ${card(`${titolo('Incassi giorno per giorno', `${intervallo(d.dal, d.al)} · confrontati con i ${vs}`, `<div class="kx-legend" aria-hidden="true"><span><i class="kx-line-key"></i>Questo periodo</span><span><i class="kx-line-key prev"></i>Periodo prima</span></div>`)}
        <div style="margin-top:16px;display:flex;flex-wrap:wrap;align-items:baseline;gap:12px">
          <p class="kx-hero">${conta(k.incassi, 'euroTondo')}</p>${delta(k.incassi, k.incassiPrima)}
          ${migliore && migliore.totale > 0 ? `<span class="kx-delta"><span class="vs">giorno migliore ${giornoBreve(migliore.giorno)} · ${euroTondo(migliore.totale)}</span></span>` : ''}
        </div>
        ${lineaIncassi(d.giorni)}
        ${tabellaDati(['Giorno', 'Incassi', 'Ordini', 'Stesso giorno, periodo prima'], d.giorni.map((g) => [giornoLungo(g.giorno), euro(g.totale), intero(g.ordini), euro(g.prima)]))}`, { label: 'Andamento degli incassi', ritardo: 0.1 })}
      <div class="kx-g-a">
        ${card(`${titolo('Incassi per categoria', 'Cosa ha portato ogni voce, giorno per giorno', legenda(CAT))}
          ${colonne3D(d.giorni)}
          ${tabellaDati(['Giorno', 'T-Shirt', 'Felpe', 'Spedizione', 'Totale'], d.giorni.map((g) => [giornoBreve(g.giorno), euro(g.tshirt), euro(g.felpa), euro(g.spedizione), euro(g.totale)]))}`, { label: 'Incassi per categoria', ritardo: 0.15 })}
        ${card(`${titolo('Ordini, passo per passo', `Ordini pagati nel periodo e fin dove sono arrivati · ${intero(d.imbuto.rimborsati)} rimborsati`)}
          ${imbuto([{ nome: 'Pagati dal cliente', valore: d.imbuto.pagati }, { nome: 'Spediti', valore: d.imbuto.spediti }, { nome: 'Con numero di tracking', valore: d.imbuto.tracciati }])}`, { label: 'Imbuto degli ordini', ritardo: 0.2 })}
      </div>
      <div class="kx-g2">
        ${card(`${titolo('Spedizione scelta', 'Incassi per tipo di spedizione scelto dal cliente alla cassa')}
          ${ciambella(d.consegna.map((c) => ({ nome: c.nome, valore: c.incassi, colore: VIA_COLORE[c.via], nota: `${intero(c.ordini)} ordini` })), euroTondo(d.consegna.reduce((s, c) => s + c.incassi, 0)))}`, { label: 'Spedizione scelta', ritardo: 0.25 })}
        ${card(`${titolo('Obiettivo del mese', `Incassi dal ${giornoBreve(m.dal)} a oggi. Il periodo scelto sopra non cambia questo riquadro.`,
          `<button class="kx-btn" type="button" data-kx="obiettivo" style="padding:6px 12px;font-size:12px">${m.obiettivo ? 'Cambia obiettivo' : 'Imposta obiettivo'}</button>`)}
          <form class="kx-form" id="kxGoal" hidden style="margin-top:12px">
            <label class="kx-field">Obiettivo mensile (€)<input class="kx-input" name="obiettivo" inputmode="decimal" value="${m.obiettivo || ''}" style="width:160px"></label>
            <button class="kx-btn red" type="submit">Salva</button><button class="kx-btn" type="button" data-kx="annulla-obiettivo">Annulla</button>
          </form><p class="kx-err" id="kxGoalErr" hidden></p>
          ${m.obiettivo ? `<div style="margin-top:12px;display:grid;grid-template-columns:auto 1fr;gap:20px;align-items:center">${quadrante(m.incassi, m.obiettivo)}
            <dl style="display:grid;gap:16px;margin:0">
              <div><dt class="kx-label">Incassati nel mese</dt><dd style="margin:2px 0 0" class="kx-h2">${conta(m.incassi, 'euroTondo')}</dd></div>
              <div><dt class="kx-label">Obiettivo</dt><dd style="margin:2px 0 0" class="kx-h2">${euroTondo(m.obiettivo)}</dd></div>
              <div><dt class="kx-label">${m.incassi >= m.obiettivo ? "Sopra l'obiettivo" : 'Mancano'}</dt><dd style="margin:2px 0 0" class="kx-h2">${euroTondo(Math.abs(m.obiettivo - m.incassi))}</dd></div>
            </dl></div>`
          : `<p class="kx-sub" style="margin-top:22px;font-size:14px">Nessun obiettivo impostato. Incassati nel mese finora: <strong style="color:var(--k-paper)">${euro(m.incassi)}</strong>. Imposta un obiettivo per vedere a che punto siete.</p>`}`, { label: 'Obiettivo del mese', ritardo: 0.3 })}
      </div></div>`;
  }

  const COLORI_FLUSSO = {
    '0:T-Shirt': C.red, '0:Felpe': C.gold, '0:T-Shirt e Felpe': C.blue,
    '1:Standard': C.red, '1:Standard gratuita': C.gold, '1:Express': C.blue, '1:Senza spedizione indicata': C.dim,
    '2:Da spedire': C.red, '2:Spedito': C.gold, '2:Rimborsato': C.blue,
  };
  function vistaClienti(d) {
    const k = d.kpi;
    const top = d.province.slice(0, 8);
    const max = top[0] ? top[0].ordini : 1;
    return `<div class="kx-stack">
      <div class="kx-g4">
        ${tile({ label: `Clienti · ultimi ${d.range} giorni`, value: k.clienti, f: 'intero', nota: `${k.ordini} ordini · ${String(k.perCliente).replace('.', ',')} per cliente` })}
        ${tile({ label: 'Clienti nuovi', value: k.nuovi, f: 'intero', nota: 'primo acquisto in questo periodo', ritardo: 0.07 })}
        ${tile({ label: 'Clienti di ritorno', value: k.ritorno, f: 'intero', nota: 'avevano già comprato prima', ritardo: 0.14 })}
        ${tile({ label: 'Province raggiunte', value: k.province, f: 'intero', nota: k.estero ? `${k.estero} ordini spediti all'estero` : 'nessun ordine dall\'estero', ritardo: 0.21 })}
      </div>
      ${card(`${titolo('Dove sono i clienti', `Ordini per provincia di spedizione · ${intervallo(d.dal, d.al)}`)}
        ${d.province.length === 0 ? '<p class="kx-empty">Nessuna spedizione in Italia nel periodo.</p>' : `<div class="kx-g-map">
          <div>${mappaProvince(d.province)}</div>
          <div><h3 class="kx-label" style="margin:0 0 8px 12px">Province con più ordini</h3>
            ${top.map((p) => `<div class="kx-prov" data-s="${esc(p.sigla)}"><span>${esc(p.nome)} <span style="color:var(--kx-muted)">(${esc(p.sigla)})</span></span><span class="kx-num" style="color:var(--kx-muted)">${intero(p.ordini)} · ${euroTondo(p.incassi)}</span><span class="t"><i style="width:${(p.ordini / max) * 100}%"></i></span></div>`).join('')}
            ${d.estero.length ? `<h3 class="kx-label" style="margin:18px 0 8px 12px">Estero</h3>${d.estero.map((p) => `<div class="kx-prov"><span>${esc(p.nome)}</span><span class="kx-num" style="color:var(--kx-muted)">${intero(p.ordini)} · ${euroTondo(p.incassi)}</span></div>`).join('')}` : ''}
          </div></div>`}
        ${tabellaDati(['Provincia', 'Ordini', 'Incassi'], [...d.province.map((p) => [`${esc(p.nome)} (${esc(p.sigla)})`, intero(p.ordini), euro(p.incassi)]), ...d.estero.map((p) => [esc(p.nome), intero(p.ordini), euro(p.incassi)])])}`, { label: 'Dove sono i clienti', tilt: 0, ritardo: 0.1 })}
      ${card(`${titolo('Percorso degli ordini', `Gli ${intero(d.ordiniNati)} ordini pagati nel periodo: cosa hanno comprato, come li ricevono, a che punto sono`)}
        ${d.ordiniNati === 0 ? '<p class="kx-empty">Nessun ordine nel periodo.</p>' : sankey(d.flussi, ['Cosa', 'Spedizione', 'Esito'], COLORI_FLUSSO)}
        ${tabellaDati(['Da', 'A', 'Ordini'], d.flussi.map((f) => [esc(f.da.slice(2)), esc(f.a.slice(2)), intero(f.ordini)]))}`, { label: 'Percorso degli ordini', ritardo: 0.15 })}
    </div>`;
  }

  function vistaProdotti(d) {
    const k = d.kpi;
    if (!S.scelto || !d.venduti.some((x) => x.id === S.scelto)) S.scelto = d.venduti[0] ? d.venduti[0].id : null;
    const q = S.cerca.trim().toLowerCase();
    const lista = q ? d.venduti.filter((p) => `${p.nome} ${p.serie}`.toLowerCase().includes(q)) : d.venduti;
    const p = d.venduti.find((x) => x.id === S.scelto) || null;
    const catNome = (c) => (c === 'felpa' ? 'Felpa' : 'T-Shirt');
    return `<div class="kx-stack">
      <div class="kx-g4">
        ${tile({ label: `Pezzi venduti · ultimi ${d.range} giorni`, value: k.pezzi, f: 'intero' })}
        ${tile({ label: 'Incassi dai prodotti', value: k.incassi, nota: 'senza spedizione, sconti già tolti', ritardo: 0.07 })}
        ${tile({ label: 'Prodotti venduti', value: k.prodottiVenduti, f: 'intero', nota: `su ${intero(k.inCatalogo)} in catalogo`, ritardo: 0.14 })}
        ${tile({ label: 'Taglia più venduta', testo: k.tagliaTop || '—', nota: k.tagliaTop ? `${k.tagliaTopPezzi} pezzi` : 'nessuna vendita', ritardo: 0.21 })}
      </div>
      <div class="kx-g-b">
        ${card(`${titolo('Vendite per prodotto', `${intervallo(d.dal, d.al)} · dal più incassato`, `<input class="kx-search" type="search" id="kxCerca" value="${esc(S.cerca)}" placeholder="Cerca un prodotto" aria-label="Cerca un prodotto">`)}
          <div id="kxListaProdotti">${listaProdotti(d, lista)}</div>`, { label: 'Vendite per prodotto', tilt: 0.6, ritardo: 0.1 })}
        <div class="kx-stack">
          ${card(p ? `<div style="display:flex;gap:16px;align-items:flex-start">
              ${p.img ? `<img class="kx-thumb big" src="${esc(p.img)}" alt="">` : '<span class="kx-thumb big"></span>'}
              <div style="min-width:0"><h2 class="kx-h2">${esc(p.nome)}</h2>
                <p class="kx-sub">${esc([catNome(p.cat), p.serie].filter(Boolean).join(' · '))}</p>
                ${p.prezzo !== null ? `<p style="margin-top:4px;color:var(--k-gold-soft);font-size:14px">${euro(p.prezzo)}</p>` : ''}
                ${p.link ? `<a href="${esc(p.link)}" target="_blank" rel="noopener" class="kx-sub" style="display:inline-block;text-decoration:underline;text-underline-offset:4px">Apri nel sito ↗</a>` : ''}
              </div></div>
            <dl class="kx-dl"><div><dt class="kx-label">Pezzi</dt><dd>${intero(p.pezzi)}</dd></div><div><dt class="kx-label">Ordini</dt><dd>${intero(p.ordini)}</dd></div><div><dt class="kx-label">Incassi</dt><dd>${euroTondo(p.incassi)}</dd></div></dl>
            <p class="kx-label" style="margin-top:20px">Pezzi venduti al giorno</p>${sparkline(p.perGiorno, C.gold)}
            ${p.taglie.length ? `<p class="kx-label" style="margin-top:16px">Taglie</p><div class="kx-chips">${p.taglie.map((t) => `<span><b>${esc(t.taglia)}</b>${intero(t.pezzi)}</span>`).join('')}</div>` : ''}`
            : '<p class="kx-empty">Nessuna vendita nel periodo.</p>', { label: 'Dettaglio del prodotto', ritardo: 0.15 })}
          ${card(`${titolo('Taglie vendute', 'Tutti i prodotti, pezzi per taglia')}${barre(d.perTaglia.map((t) => ({ label: t.taglia, value: t.pezzi })), (v) => `${v} pz`)}`, { label: 'Taglie vendute', ritardo: 0.2 })}
        </div>
      </div></div>`;
  }
  function listaProdotti(d, lista) {
    if (!lista.length) return `<p class="kx-empty">${d.venduti.length ? 'Nessun prodotto con questo nome.' : 'Nessuna vendita nel periodo.'}</p>`;
    return `<div class="kx-scroll"><table class="kx-table"><thead><tr><th>Prodotto</th><th class="r">Pezzi</th><th class="r">Incassi</th></tr></thead><tbody>
      ${lista.map((x) => `<tr class="pick${x.id === S.scelto ? ' sel' : ''}" data-prodotto="${esc(x.id)}"><td><button type="button" class="kx-prod" style="background:none;border:0;padding:0;color:inherit;text-align:left;cursor:pointer;min-width:0" aria-pressed="${x.id === S.scelto}">
        ${x.img ? `<img class="kx-thumb" src="${esc(x.img)}" alt="" loading="lazy">` : '<span class="kx-thumb"></span>'}<span style="min-width:0"><span>${esc(x.nome)}</span><span style="font-size:11px;color:var(--kx-muted)">${esc(x.cat === 'felpa' ? 'Felpa' : 'T-Shirt')}${x.serie ? ' · ' + esc(x.serie) : ''}</span></span></button></td>
        <td class="r">${intero(x.pezzi)}</td><td class="r">${euro(x.incassi)}</td></tr>`).join('')}
    </tbody></table></div>`;
  }

  const COLONNE_REPORT = [
    ['giorno', 'Giorno'], ['tshirt', 'T-Shirt'], ['felpa', 'Felpe'], ['spedizione', 'Spedizioni'], ['sconti', 'Sconti'],
    ['incassi', 'Incassi totali'], ['rimborsi', 'Rimborsi'], ['ricavi', 'Ricavi'], ['ordini', 'Ordini'], ['pezzi', 'Pezzi'], ['scontrino', 'Scontrino medio'],
  ];
  const INTERI = new Set(['ordini', 'pezzi']);
  function vistaReport(d) {
    const confronto = [
      ['Incassi totali', d.a.incassi, d.b.incassi, 'euro', true],
      ['Incassi T-Shirt', d.a.tshirt, d.b.tshirt, 'euro', true],
      ['Incassi Felpe', d.a.felpa, d.b.felpa, 'euro', true],
      ['Spedizioni pagate', d.a.spedizione, d.b.spedizione, 'euro', true],
      ['Sconti concessi', d.a.sconti, d.b.sconti, 'euro', false],
      ['Rimborsi', d.a.rimborsi, d.b.rimborsi, 'euro', false],
      ['Ricavi', d.a.ricavi, d.b.ricavi, 'euro', true],
      ['Ordini', d.a.ordini, d.b.ordini, 'intero', true],
      ['Pezzi venduti', d.a.pezzi, d.b.pezzi, 'intero', true],
      ['Scontrino medio', d.a.scontrino, d.b.scontrino, 'euro', true],
    ];
    const data = (name, v, l) => `<label class="kx-field">${l}<input class="kx-input" type="date" name="${name}" value="${esc(v)}"></label>`;
    const cella = (r, kk) => (kk === 'giorno' ? giornoLungo(r.giorno) : INTERI.has(kk) ? intero(r[kk]) : kk === 'rimborsi' || kk === 'sconti' || kk === 'scontrino' ? (r[kk] ? euro(r[kk]) : '—') : euro(r[kk]));
    return `<div class="kx-stack">
      ${card(`<form class="kx-form" id="kxReport">
          <fieldset><legend class="kx-label">Periodo</legend>${data('dal', d.dal, 'Dal')}${data('al', d.al, 'Al')}</fieldset>
          <fieldset><legend class="kx-label">Confronta con</legend>${data('cdal', d.cdal, 'Dal')}${data('cal', d.cal, 'Al')}</fieldset>
          <button class="kx-btn red" type="submit">Aggiorna</button>
          <button class="kx-btn" type="button" data-kx="csv"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>Esporta CSV</button>
        </form><p class="kx-note">Senza date: ultimi 30 giorni, confrontati con i 30 prima. Al massimo un anno per periodo.</p>`, { label: 'Scegli i periodi', tilt: 0 })}
      ${card(`${titolo('Prima e dopo', `${intervallo(d.dal, d.al)} (${d.a.giorni} giorni) confrontato con ${intervallo(d.cdal, d.cal)} (${d.b.giorni} giorni)`)}
        <div style="overflow-x:auto;margin-top:16px"><table class="kx-table" style="min-width:560px"><thead><tr><th>Voce</th><th class="r">Periodo</th><th class="r">Confronto</th><th class="r">Variazione</th></tr></thead><tbody>
        ${confronto.map(([nome, a, b, f, buono]) => `<tr><td>${nome}</td><td class="r">${F[f](a)}</td><td class="r dim">${F[f](b)}</td><td class="r">${delta(a, b, { salitaBuona: buono, f })}</td></tr>`).join('')}
        </tbody></table></div>`, { label: 'Confronto fra i due periodi', ritardo: 0.08 })}
      ${card(`${titolo('Letture giornaliere', 'Un giorno per riga, gli stessi numeri del file esportato')}
        <div class="kx-scroll" style="max-height:560px;overflow-x:auto"><table class="kx-table" style="min-width:980px">
          <thead><tr>${COLONNE_REPORT.map(([kk, t]) => `<th class="${kk === 'giorno' ? '' : 'r'}">${t}</th>`).join('')}</tr></thead>
          <tbody>${d.righe.slice().reverse().map((r) => `<tr>${COLONNE_REPORT.map(([kk]) => `<td class="${kk === 'giorno' ? '' : 'r'}${kk === 'rimborsi' || kk === 'sconti' ? ' dim' : ''}">${cella(r, kk)}</td>`).join('')}</tr>`).join('')}</tbody>
          <tfoot><tr><td>Totale</td>${COLONNE_REPORT.slice(1).map(([kk]) => `<td class="r">${INTERI.has(kk) ? intero(d.a[kk]) : euro(d.a[kk === 'incassi' ? 'incassi' : kk])}</td>`).join('')}</tr></tfoot>
        </table></div>`, { label: 'Letture giornaliere', tilt: 0, ritardo: 0.14 })}
    </div>`;
  }

  function esportaCsv(d) {
    const num = (v) => Number(v || 0).toFixed(2).replace('.', ',');
    const righe = [
      COLONNE_REPORT.map((c) => c[1]).join(';'),
      ...d.righe.map((r) => COLONNE_REPORT.map(([kk]) => (kk === 'giorno' ? r.giorno : INTERI.has(kk) ? String(r[kk]) : num(r[kk]))).join(';')),
    ];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + righe.join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `ikaritokyo-report-${d.dal}-${d.al}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ── disegno e movimento ── */
  function disegna() {
    const d = S.dati;
    const corpo = { panoramica: vistaPanoramica, incassi: vistaIncassi, clienti: vistaClienti, prodotti: vistaProdotti, report: vistaReport }[S.vista](d);
    root().innerHTML = `<div class="wrap">${testata()}<div class="kx-body">${corpo}</div>${glossario()}</div>`;
    monta();
    anima();
  }

  function pillole() {
    for (const box of root().querySelectorAll('[data-pill]')) {
      const pill = box.querySelector('.kx-pill');
      const a = box.querySelector('[aria-current="page"], [aria-pressed="true"]');
      if (!pill || !a) continue;
      const metti = (el) => Object.assign(pill.style, { transform: `translate(${el.offsetLeft}px, ${el.offsetTop}px)`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
      const chiave = box.dataset.pill;
      const prima = S.pillPrima[chiave];
      const da = prima ? box.querySelector(`[data-key="${prima}"]`) : null;
      const g = G();
      if (g && da && da !== a && da.offsetTop === a.offsetTop) {
        g.set(pill, { x: da.offsetLeft, y: da.offsetTop, width: da.offsetWidth, height: da.offsetHeight, transform: '' });
        const left = Math.min(da.offsetLeft, a.offsetLeft);
        const right = Math.max(da.offsetLeft + da.offsetWidth, a.offsetLeft + a.offsetWidth);
        g.timeline()
          .to(pill, { x: left, width: right - left, scaleY: 0.86, duration: 0.18, ease: 'power2.in' })
          .to(pill, { x: a.offsetLeft, width: a.offsetWidth, scaleY: 1, duration: 0.6, ease: 'elastic.out(1, .6)' });
      } else if (g) g.set(pill, { x: a.offsetLeft, y: a.offsetTop, width: a.offsetWidth, height: a.offsetHeight });
      else metti(a);
      S.pillPrima[chiave] = a.dataset.key;
    }
  }

  function anima() {
    pillole();
    const g = G();
    for (const el of root().querySelectorAll('[data-count]')) {
      const v = Number(el.dataset.count);
      const f = F[el.dataset.f] || intero;
      if (!g) { el.textContent = f(v); continue; }
      const st = { v: 0 };
      el.textContent = f(0);
      g.to(st, { v, duration: 1.2, ease: 'power3.out', onUpdate: () => { el.textContent = f(st.v); }, onComplete: () => { el.textContent = f(v); } });
    }
    animaQuadranti();
    for (const c of root().querySelectorAll('.kx-card')) {
      const max = Number(c.dataset.tilt || 0);
      c.addEventListener('pointermove', (e) => {
        const b = c.getBoundingClientRect();
        const x = e.clientX - b.left; const y = e.clientY - b.top;
        c.style.setProperty('--mx', `${x}px`); c.style.setProperty('--my', `${y}px`);
        if (g && max) g.to(c, { rotationX: (0.5 - y / b.height) * max, rotationY: (x / b.width - 0.5) * max, transformPerspective: 1000, duration: 0.6, ease: 'power3.out', overwrite: 'auto' });
      });
      c.addEventListener('pointerleave', () => { if (g && max) g.to(c, { rotationX: 0, rotationY: 0, duration: 0.6, ease: 'power3.out', overwrite: 'auto' }); });
      if (g) g.fromTo(c, { rotationX: 18, y: 40, scale: 0.97, opacity: 0, transformOrigin: '50% 0%', transformPerspective: 1000 },
        { rotationX: 0, y: 0, scale: 1, opacity: 1, duration: 1, ease: 'power3.out', delay: Number(c.dataset.ritardo || 0), clearProps: 'opacity,scale,y' });
    }
    if (g) g.fromTo(root().querySelectorAll('.kx-bar .t i, .kx-prov .t i'), { scaleX: 0, transformOrigin: '0% 50%' }, { scaleX: 1, duration: 0.9, ease: 'power3.out', stagger: 0.04, delay: 0.2 });
  }

  /* ── azioni ── */
  document.addEventListener('click', async (e) => {
    const el = root();
    if (!el || !el.contains(e.target)) return;
    const b = e.target.closest('[data-kx], [data-r], [data-period], [data-cerca], tr[data-prodotto]');
    if (!b) return;
    if (b.dataset.r) { location.hash = hrefVista(S.vista, { r: b.dataset.r }); return; }
    if (b.dataset.period) { location.hash = hrefVista('panoramica', { period: b.dataset.period }); return; }
    if (b.dataset.cerca) { if (window.ikariDash) window.ikariDash.cerca(b.dataset.cerca); return; }
    if (b.dataset.prodotto) {
      S.scelto = b.dataset.prodotto;
      const y = window.scrollY;
      disegnaSenzaEntrata();
      window.scrollTo(0, y);
      return;
    }
    const azione = b.dataset.kx;
    if (azione === 'riprova') return carica();
    if (azione === 'blocca') {
      b.disabled = true;
      await call('analytics-lock', {}).catch(() => {});
      stopKeep();
      return lucchetto('locked');
    }
    if (azione === 'csv' && S.dati) return esportaCsv(S.dati);
    if (azione === 'obiettivo') {
      const f = document.getElementById('kxGoal');
      f.hidden = false; b.hidden = true; f.obiettivo.focus();
      return;
    }
    if (azione === 'annulla-obiettivo') {
      document.getElementById('kxGoal').hidden = true;
      el.querySelector('[data-kx="obiettivo"]').hidden = false;
    }
  });

  /* Scegliere un prodotto ridisegna senza rifare l'entrata delle card. */
  function disegnaSenzaEntrata() {
    const corpo = root().querySelector('.kx-body');
    corpo.innerHTML = vistaProdotti(S.dati);
    monta();
    const g = G();
    for (const el of corpo.querySelectorAll('[data-count]')) el.textContent = (F[el.dataset.f] || intero)(Number(el.dataset.count));
    if (g) g.fromTo(corpo.querySelectorAll('.kx-card[aria-label="Dettaglio del prodotto"]'), { opacity: 0.4 }, { opacity: 1, duration: 0.4 });
    const input = document.getElementById('kxCerca');
    if (input && S.cerca) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  document.addEventListener('input', (e) => {
    if (e.target.id !== 'kxCerca' || !S.dati) return;
    S.cerca = e.target.value;
    const q = S.cerca.trim().toLowerCase();
    const lista = q ? S.dati.venduti.filter((p) => `${p.nome} ${p.serie}`.toLowerCase().includes(q)) : S.dati.venduti;
    document.getElementById('kxListaProdotti').innerHTML = listaProdotti(S.dati, lista);
  });

  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'kxReport') {
      e.preventDefault();
      const q = {};
      for (const k of ['dal', 'al', 'cdal', 'cal']) if (f[k].value) q[k] = f[k].value;
      location.hash = hrefVista('report', q);
    } else if (f.id === 'kxGoal') {
      e.preventDefault();
      const err = document.getElementById('kxGoalErr');
      const b = f.querySelector('button[type=submit]'); b.disabled = true; err.hidden = true;
      try {
        const r = await call('analytics-goal', { obiettivo: f.obiettivo.value });
        if (r.status === 423) return lucchetto(r.data.lock);
        if (!r.ok) { err.textContent = r.data.error || 'Errore'; err.hidden = false; b.disabled = false; return; }
        await carica();
      } catch (ex) { err.textContent = ex.message; err.hidden = false; b.disabled = false; }
    }
  });

  window.ikariAnalytics = { show, hide };
})();
