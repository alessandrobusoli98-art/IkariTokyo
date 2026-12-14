/*
 * I numeri della sezione Analytics della dashboard, calcolati dagli ordini
 * Stripe (non c'è un database). Stesse regole del gestionale Kaioken, senza
 * la cucina:
 *
 *   INCASSO   importo pagato dal cliente (spedizione compresa, sconti tolti),
 *             nel giorno del pagamento. Ikari addebita subito alla cassa: non
 *             ci sono ordini "solo autorizzati" in attesa di conferma.
 *   RIMBORSO  importo restituito, nel giorno del rimborso (da Stripe).
 *   RICAVI    incassi − rimborsi. IVA inclusa, commissioni Stripe non tolte.
 *
 * I giorni sono quelli di Roma: un ordine delle 00:30 del 3 marzo è del 3
 * marzo anche se in UTC è del 2. Solo dati veri: nessun numero di esempio.
 */

const GIORNO = 86_400_000;
const RANGES = [7, 14, 30, 90];
const PERIODS = { today: 'Oggi', week: '7 giorni', month: '30 giorni', all: 'Tutto' };

const resolveRange = (v) => RANGES.find((r) => String(r) === String(v)) || 30;
const resolvePeriod = (v) => (Object.prototype.hasOwnProperty.call(PERIODS, v) ? v : 'month');

const fmtGiorno = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' });
const giornoRoma = (ms) => fmtGiorno.format(new Date(ms));
const aggiungiGiorni = (g, n) => new Date(new Date(`${g}T12:00:00Z`).getTime() + n * GIORNO).toISOString().slice(0, 10);
const oggiRoma = () => giornoRoma(Date.now());
const eur = (cent) => Math.round(Number(cent || 0)) / 100;
const r2 = (v) => Math.round(Number(v || 0) * 100) / 100;

function giorniFra(dal, al) {
  const out = [];
  for (let g = dal; g <= al && out.length < 1000; g = aggiungiGiorni(g, 1)) out.push(g);
  return out;
}

/** Finestra corrente (ultimi N giorni, oggi compreso) e precedente di pari durata. */
function finestre(range, oggi = oggiRoma()) {
  const al = oggi;
  const dal = aggiungiGiorni(al, -(range - 1));
  const alPrima = aggiungiGiorni(dal, -1);
  const dalPrima = aggiungiGiorni(alPrima, -(range - 1));
  return { dal, al, dalPrima, alPrima };
}

/** Ora, giorno, mese e anno di un istante sull'orologio di Roma. */
function partiRoma(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute, s: +p.second };
}

/** Inizio del periodo ("oggi" = mezzanotte di Roma); null per "tutto". */
function sinceForPeriod(period, ora = Date.now()) {
  if (period === 'today') {
    const p = partiRoma(ora);
    return ora - ((p.h * 60 + p.min) * 60 + p.s) * 1000 - (ora % 1000);
  }
  if (period === 'week') return ora - 7 * GIORNO;
  if (period === 'month') return ora - 30 * GIORNO;
  return null;
}

/* ── Le parole degli ordini ───────────────────────────────────── */
const NOME_CAT = { tshirt: 'T-Shirt', felpa: 'Felpe' };
const VIE = {
  standard: 'Standard',
  gratuita: 'Standard gratuita',
  express: 'Express',
  nessuna: 'Senza spedizione indicata',
};
function viaDi(o) {
  const l = String(o.shippingLabel || '').toLowerCase();
  if (!l) return 'nessuna';
  if (l.includes('express')) return 'express';
  if (l.includes('gratuit') || (o.shippingCost === 0 && l.includes('standard'))) return 'gratuita';
  return 'standard';
}
const ESITI = { spedito: 'Spedito', 'da-spedire': 'Da spedire', rimborsato: 'Rimborsato' };

const nomeProdotto = (n) => String(n || 'Articolo').replace(/\s*—\s*(T-Shirt|Felpa)\s*$/i, '');
const pezziDi = (o) => o.items.reduce((s, i) => s + (i.qty || 0), 0);

/* ── Province (come in Kaioken: sigla o nome scritto dal cliente) ─ */
const NOMI_PROVINCE = {
  AG: 'Agrigento', AL: 'Alessandria', AN: 'Ancona', AO: 'Aosta', AP: 'Ascoli Piceno', AQ: "L'Aquila", AR: 'Arezzo',
  AT: 'Asti', AV: 'Avellino', BA: 'Bari', BG: 'Bergamo', BI: 'Biella', BL: 'Belluno', BN: 'Benevento', BO: 'Bologna',
  BR: 'Brindisi', BS: 'Brescia', BT: 'Barletta-Andria-Trani', BZ: 'Bolzano', CA: 'Cagliari', CB: 'Campobasso',
  CE: 'Caserta', CH: 'Chieti', CL: 'Caltanissetta', CN: 'Cuneo', CO: 'Como', CR: 'Cremona', CS: 'Cosenza',
  CT: 'Catania', CZ: 'Catanzaro', EN: 'Enna', FC: 'Forlì-Cesena', FE: 'Ferrara', FG: 'Foggia', FI: 'Firenze',
  FM: 'Fermo', FR: 'Frosinone', GE: 'Genova', GO: 'Gorizia', GR: 'Grosseto', IM: 'Imperia', IS: 'Isernia',
  KR: 'Crotone', LC: 'Lecco', LE: 'Lecce', LI: 'Livorno', LO: 'Lodi', LT: 'Latina', LU: 'Lucca',
  MB: 'Monza e Brianza', MC: 'Macerata', ME: 'Messina', MI: 'Milano', MN: 'Mantova', MO: 'Modena',
  MS: 'Massa-Carrara', MT: 'Matera', NA: 'Napoli', NO: 'Novara', NU: 'Nuoro', OR: 'Oristano', PA: 'Palermo',
  PC: 'Piacenza', PD: 'Padova', PE: 'Pescara', PG: 'Perugia', PI: 'Pisa', PN: 'Pordenone', PO: 'Prato',
  PR: 'Parma', PT: 'Pistoia', PU: 'Pesaro e Urbino', PV: 'Pavia', PZ: 'Potenza', RA: 'Ravenna',
  RC: 'Reggio Calabria', RE: 'Reggio Emilia', RG: 'Ragusa', RI: 'Rieti', RM: 'Roma', RN: 'Rimini', RO: 'Rovigo',
  SA: 'Salerno', SI: 'Siena', SO: 'Sondrio', SP: 'La Spezia', SR: 'Siracusa', SS: 'Sassari', SU: 'Sud Sardegna',
  SV: 'Savona', TA: 'Taranto', TE: 'Teramo', TN: 'Trento', TO: 'Torino', TP: 'Trapani', TR: 'Terni', TS: 'Trieste',
  TV: 'Treviso', UD: 'Udine', VA: 'Varese', VB: 'Verbano-Cusio-Ossola', VC: 'Vercelli', VE: 'Venezia',
  VI: 'Vicenza', VR: 'Verona', VT: 'Viterbo', VV: 'Vibo Valentia',
};
const senzaAccenti = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');
function riconosciProvincia(valore) {
  const sigla = String(valore || '').trim().toUpperCase();
  if (NOMI_PROVINCE[sigla]) return sigla;
  const v = senzaAccenti(String(valore || '').replace(/^\s*(provincia|prov\.?|citt[aà] metropolitana)\s+(di|del|della|dell')?\s*/i, ''));
  if (!v) return null;
  for (const [s, nome] of Object.entries(NOMI_PROVINCE)) if (senzaAccenti(nome) === v) return s;
  return null;
}
const PAESI = { IT: 'Italia', FR: 'Francia', DE: 'Germania', ES: 'Spagna', AT: 'Austria', CH: 'Svizzera', BE: 'Belgio', NL: 'Paesi Bassi', PT: 'Portogallo', GB: 'Regno Unito', US: 'Stati Uniti', SM: 'San Marino' };

/* ── Il libro dei movimenti ───────────────────────────────────── */

/**
 * Da ordini e rimborsi Stripe a un libro unico: ogni ordine col suo giorno,
 * ogni rimborso col suo. Se Stripe non ha dato l'elenco dei rimborsi, il
 * rimborsato di un ordine conta nel giorno dell'ordine.
 */
function libro(orders, refunds) {
  const perPi = new Map();
  for (const r of refunds || []) {
    if (!r || r.status === 'failed' || r.status === 'canceled' || !r.payment_intent) continue;
    const pi = typeof r.payment_intent === 'string' ? r.payment_intent : r.payment_intent.id;
    if (!perPi.has(pi)) perPi.set(pi, []);
    perPi.get(pi).push({ amount: r.amount || 0, ms: (r.created || 0) * 1000 });
  }
  const ordini = orders.map((o) => ({ ...o, ms: o.created * 1000, giorno: giornoRoma(o.created * 1000) }));
  const rimborsi = [];
  for (const o of ordini) {
    const lista = perPi.get(o.paymentIntentId);
    if (lista && lista.length) for (const r of lista) rimborsi.push({ ordine: o, amount: r.amount, ms: r.ms, giorno: giornoRoma(r.ms) });
    else if (o.refunded > 0) rimborsi.push({ ordine: o, amount: o.refunded, ms: o.ms, giorno: o.giorno });
  }
  return { ordini, rimborsi };
}

/** Incassi giorno per giorno, per T-Shirt, Felpe e Spedizione. I giorni senza incassi ci sono, a zero. */
function incassiGiornalieri(L, dal, al) {
  const mappa = new Map(giorniFra(dal, al).map((g) => [g, { giorno: g, tshirt: 0, felpa: 0, spedizione: 0, sconti: 0, rimborsi: 0, ordini: 0, pezzi: 0 }]));
  for (const o of L.ordini) {
    const x = mappa.get(o.giorno);
    if (!x) continue;
    for (const i of o.items) x[i.cat === 'felpa' ? 'felpa' : 'tshirt'] += i.amountTotal || 0;
    // Il totale pagato è righe (già scontate) + spedizione: quello che resta è la spedizione.
    x.spedizione += Math.max(0, o.total - o.items.reduce((s, i) => s + (i.amountTotal || 0), 0));
    x.sconti += o.discount || 0;
    x.ordini += 1;
    x.pezzi += pezziDi(o);
  }
  for (const r of L.rimborsi) {
    const x = mappa.get(r.giorno);
    if (x) x.rimborsi += r.amount;
  }
  return [...mappa.values()].map((x) => ({
    ...x, tshirt: eur(x.tshirt), felpa: eur(x.felpa), spedizione: eur(x.spedizione), sconti: eur(x.sconti), rimborsi: eur(x.rimborsi),
    totale: eur(x.tshirt + x.felpa + x.spedizione),
  }));
}

/* ── Panoramica (era la vista Shop di Kaioken) ─────────────────── */
function vistaPanoramica(L, period) {
  const since = sinceForPeriod(period);
  const dentro = (ms) => since === null || ms >= since;
  const ord = L.ordini.filter((o) => dentro(o.ms));
  const rimb = L.rimborsi.filter((r) => dentro(r.ms));
  const incassi = eur(ord.reduce((s, o) => s + o.total, 0));
  const rimborsi = eur(rimb.reduce((s, r) => s + r.amount, 0));
  const daSpedire = L.ordini.filter((o) => o.status === 'da-spedire');

  const top = new Map();
  for (const o of ord) for (const i of o.items) {
    const k = nomeProdotto(i.name);
    top.set(k, (top.get(k) || 0) + (i.qty || 0));
  }

  // Andamento: ore per oggi, giorni per 7 e 30 giorni, mesi per tutto.
  const unita = period === 'today' ? 'hour' : period === 'all' ? 'month' : 'day';
  const chiave = (ms) => {
    const p = partiRoma(ms);
    const mm = String(p.m).padStart(2, '0');
    const dd = String(p.d).padStart(2, '0');
    return unita === 'hour' ? `${p.y}-${mm}-${dd}T${String(p.h).padStart(2, '0')}` : unita === 'day' ? `${p.y}-${mm}-${dd}` : `${p.y}-${mm}`;
  };
  const somme = new Map();
  for (const o of ord) somme.set(chiave(o.ms), (somme.get(chiave(o.ms)) || 0) + o.total);
  const fmt = (opts) => new Intl.DateTimeFormat('it-IT', { timeZone: 'Europe/Rome', ...opts });
  const trend = [];
  const ora = Date.now();
  if (unita === 'hour') {
    const g = giornoRoma(ora);
    for (let h = 0; h <= 23; h++) {
      const key = `${g}T${String(h).padStart(2, '0')}`;
      trend.push({ key, label: `${h}:00`, shop: eur(somme.get(key)) });
    }
  } else if (unita === 'day') {
    const n = period === 'week' ? 7 : 30;
    for (let i = n; i >= 0; i--) {
      const ms = ora - i * GIORNO;
      trend.push({ key: chiave(ms), label: fmt({ day: 'numeric', month: 'short' }).format(new Date(ms)), shop: eur(somme.get(chiave(ms))) });
    }
  } else {
    const primo = L.ordini.reduce((m, o) => Math.min(m, o.ms), ora);
    const p0 = partiRoma(primo);
    const p1 = partiRoma(ora);
    for (let y = p0.y, m = p0.m; y < p1.y || (y === p1.y && m <= p1.m); m === 12 ? (y++, (m = 1)) : m++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      trend.push({ key, label: fmt({ month: 'short', year: '2-digit' }).format(new Date(Date.UTC(y, m - 1, 15))), shop: eur(somme.get(key)) });
    }
  }

  // Transazioni: ordini nati o rimborsati nel periodo, dal più recente.
  const toccati = new Set([...ord, ...rimb.map((r) => r.ordine)]);
  const transazioni = [...toccati].sort((a, b) => b.ms - a.ms).slice(0, 200).map((o) => ({
    id: o.id,
    numero: String(o.id).replace(/^cs_(live|test)_/, '').slice(-8).toUpperCase(),
    ms: o.ms,
    cliente: o.customerName || o.customerEmail || '',
    stato: ESITI[o.status] || o.status,
    pezzi: pezziDi(o),
    totale: eur(o.total),
    rimborsato: eur(o.refunded),
  }));

  return {
    period,
    periodLabel: PERIODS[period],
    incassi,
    rimborsi,
    ricavi: r2(incassi - rimborsi),
    ordini: ord.length,
    valoreMedio: ord.length ? r2(incassi / ord.length) : 0,
    spedizioni: eur(ord.reduce((s, o) => s + Math.max(0, o.total - o.items.reduce((a, i) => a + (i.amountTotal || 0), 0)), 0)),
    sconti: eur(ord.reduce((s, o) => s + (o.discount || 0), 0)),
    pezzi: ord.reduce((s, o) => s + pezziDi(o), 0),
    daSpedire: { ordini: daSpedire.length, importo: eur(daSpedire.reduce((s, o) => s + o.total, 0)) },
    top: [...top].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 8).map(([label, value]) => ({ label, value })),
    trend,
    transazioni,
  };
}

/* ── Incassi ──────────────────────────────────────────────────── */
function vistaIncassi(L, range, obiettivo) {
  const f = finestre(range);
  const corrente = incassiGiornalieri(L, f.dal, f.al);
  const precedente = incassiGiornalieri(L, f.dalPrima, f.alPrima);
  const inizioMese = `${f.al.slice(0, 7)}-01`;
  const mese = incassiGiornalieri(L, inizioMese, f.al);
  const somma = (a, k) => a.reduce((s, g) => s + g[k], 0);
  const incassi = r2(somma(corrente, 'totale'));
  const incassiPrima = r2(somma(precedente, 'totale'));
  const n = somma(corrente, 'ordini');
  const nPrima = somma(precedente, 'ordini');

  const nati = L.ordini.filter((o) => o.giorno >= f.dal && o.giorno <= f.al);
  const consegna = Object.keys(VIE).map((via) => {
    const del = nati.filter((o) => viaDi(o) === via);
    return { via, nome: VIE[via], incassi: eur(del.reduce((s, o) => s + o.total, 0)), ordini: del.length };
  }).filter((c) => c.ordini > 0 || c.via !== 'nessuna');

  return {
    range, ...f,
    giorni: corrente.map((g, i) => ({
      giorno: g.giorno, tshirt: g.tshirt, felpa: g.felpa, spedizione: g.spedizione, totale: g.totale, ordini: g.ordini,
      prima: precedente[i] ? precedente[i].totale : 0, giornoPrima: precedente[i] ? precedente[i].giorno : null,
    })),
    kpi: {
      incassi, incassiPrima, ordini: n, ordiniPrima: nPrima,
      scontrino: n ? r2(incassi / n) : 0, scontrinoPrima: nPrima ? r2(incassiPrima / nPrima) : 0,
      rimborsi: r2(somma(corrente, 'rimborsi')), rimborsiPrima: r2(somma(precedente, 'rimborsi')),
    },
    imbuto: {
      pagati: nati.length,
      spediti: nati.filter((o) => o.shipment.status === 'spedito' || o.shipment.shippedAt).length,
      tracciati: nati.filter((o) => o.shipment.tracking).length,
      rimborsati: nati.filter((o) => o.status === 'rimborsato').length,
    },
    consegna,
    mese: { dal: inizioMese, al: f.al, incassi: r2(somma(mese, 'totale')), obiettivo: obiettivo > 0 ? obiettivo : null },
  };
}

/* ── Clienti ──────────────────────────────────────────────────── */
function vistaClienti(L, range) {
  const f = finestre(range);
  const nati = L.ordini.filter((o) => o.giorno >= f.dal && o.giorno <= f.al);
  const email = (o) => String(o.customerEmail || '').trim().toLowerCase();
  const primo = new Map();
  for (const o of L.ordini) if (email(o)) primo.set(email(o), Math.min(primo.get(email(o)) ?? Infinity, o.ms));
  const clienti = new Set(nati.map(email).filter(Boolean));
  const inizio = new Date(`${f.dal}T00:00:00Z`).getTime() - 2 * 3_600_000;
  const nuovi = [...clienti].filter((e) => (primo.get(e) ?? 0) >= inizio).length;

  const perProvincia = new Map();
  const perPaese = new Map();
  for (const o of nati) {
    const a = o.address || {};
    const paese = String(a.country || '').toUpperCase();
    if (paese && paese !== 'IT') {
      const x = perPaese.get(paese) || { ordini: 0, incassi: 0 };
      x.ordini++; x.incassi = r2(x.incassi + eur(o.total));
      perPaese.set(paese, x);
      continue;
    }
    const p = riconosciProvincia(a.state);
    if (!p) continue;
    const x = perProvincia.get(p) || { ordini: 0, incassi: 0 };
    x.ordini++; x.incassi = r2(x.incassi + eur(o.total));
    perProvincia.set(p, x);
  }
  const province = [...perProvincia].map(([sigla, x]) => ({ sigla, nome: NOMI_PROVINCE[sigla] || sigla, ...x }))
    .sort((a, b) => b.ordini - a.ordini || b.incassi - a.incassi);
  const estero = [...perPaese].map(([codice, x]) => ({ codice, nome: PAESI[codice] || codice, ...x }))
    .sort((a, b) => b.ordini - a.ordini);

  // Percorso: cosa hanno comprato → come lo ricevono → a che punto è.
  const categoria = (o) => {
    const cats = new Set(o.items.map((i) => i.cat));
    return cats.size > 1 ? 'T-Shirt e Felpe' : cats.has('felpa') ? 'Felpe' : 'T-Shirt';
  };
  const archi = new Map();
  const conta = (a, b) => archi.set(`${a}→${b}`, (archi.get(`${a}→${b}`) || 0) + 1);
  for (const o of nati) {
    conta(`0:${categoria(o)}`, `1:${VIE[viaDi(o)]}`);
    conta(`1:${VIE[viaDi(o)]}`, `2:${ESITI[o.status] || 'Da spedire'}`);
  }
  const flussi = [...archi].map(([k, v]) => { const [da, a] = k.split('→'); return { da, a, ordini: v }; });

  return {
    range, ...f,
    kpi: {
      clienti: clienti.size, nuovi, ritorno: clienti.size - nuovi, ordini: nati.length,
      perCliente: clienti.size ? Math.round((nati.length / clienti.size) * 10) / 10 : 0,
      province: province.length, estero: estero.reduce((s, p) => s + p.ordini, 0),
    },
    province, estero, flussi, ordiniNati: nati.length,
  };
}

/* ── Prodotti ─────────────────────────────────────────────────── */
function vistaProdotti(L, range, catalogo) {
  const f = finestre(range);
  const giorni = giorniFra(f.dal, f.al);
  const indice = new Map(giorni.map((g, i) => [g, i]));
  const perId = new Map((catalogo || []).map((p) => [p.id, p]));
  const agg = new Map();
  const taglie = new Map();
  for (const o of L.ordini) {
    if (o.giorno < f.dal || o.giorno > f.al) continue;
    const visti = new Set();
    for (const i of o.items) {
      const id = i.productId || `nome:${nomeProdotto(i.name)}`;
      const c = perId.get(i.productId);
      const x = agg.get(id) || {
        id, nome: c ? c.name : nomeProdotto(i.name), serie: c ? c.series : '', cat: i.cat,
        img: i.image || (c ? c.imgB : ''), prezzo: c ? c.price : null, link: c ? `/product?id=${encodeURIComponent(c.id)}` : null,
        pezzi: 0, incassi: 0, ordini: 0, perGiorno: giorni.map(() => 0), taglie: {},
      };
      x.pezzi += i.qty || 0;
      x.incassi = r2(x.incassi + eur(i.amountTotal));
      if (!visti.has(id)) { x.ordini++; visti.add(id); }
      const k = indice.get(o.giorno);
      if (k !== undefined) x.perGiorno[k] += i.qty || 0;
      if (i.size) {
        x.taglie[i.size] = (x.taglie[i.size] || 0) + (i.qty || 0);
        taglie.set(i.size, (taglie.get(i.size) || 0) + (i.qty || 0));
      }
      agg.set(id, x);
    }
  }
  const ORDINE_TAGLIE = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'];
  const ordinaTaglie = (a, b) => (ORDINE_TAGLIE.indexOf(a) + 1 || 99) - (ORDINE_TAGLIE.indexOf(b) + 1 || 99) || a.localeCompare(b);
  const venduti = [...agg.values()].sort((a, b) => b.incassi - a.incassi || b.pezzi - a.pezzi).map((x) => ({
    ...x, taglie: Object.entries(x.taglie).sort((a, b) => ordinaTaglie(a[0], b[0])).map(([taglia, pezzi]) => ({ taglia, pezzi })),
  }));
  const perTaglia = [...taglie].sort((a, b) => ordinaTaglie(a[0], b[0])).map(([taglia, pezzi]) => ({ taglia, pezzi }));
  const piuVenduta = perTaglia.slice().sort((a, b) => b.pezzi - a.pezzi)[0] || null;
  return {
    range, ...f, giorni, venduti, perTaglia,
    kpi: {
      pezzi: venduti.reduce((s, x) => s + x.pezzi, 0),
      incassi: r2(venduti.reduce((s, x) => s + x.incassi, 0)),
      prodottiVenduti: venduti.length,
      inCatalogo: (catalogo || []).length,
      tagliaTop: piuVenduta ? piuVenduta.taglia : null,
      tagliaTopPezzi: piuVenduta ? piuVenduta.pezzi : 0,
    },
  };
}

/* ── Report ───────────────────────────────────────────────────── */
const valida = (g) => (typeof g === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(g) && !Number.isNaN(Date.parse(g)) ? g : null);

function periodoReport(p) {
  const oggi = oggiRoma();
  let al = valida(p.al) || oggi;
  let dal = valida(p.dal) || aggiungiGiorni(al, -29);
  if (dal > al) [dal, al] = [al, dal];
  // Al massimo un anno per volta: le righe sono una per giorno.
  if (giorniFra(dal, al).length > 366) dal = aggiungiGiorni(al, -365);
  const durata = giorniFra(dal, al).length;
  let cal = valida(p.cal) || aggiungiGiorni(dal, -1);
  let cdal = valida(p.cdal) || aggiungiGiorni(cal, -(durata - 1));
  if (cdal > cal) [cdal, cal] = [cal, cdal];
  if (giorniFra(cdal, cal).length > 366) cdal = aggiungiGiorni(cal, -365);
  return { dal, al, cdal, cal };
}

function vistaReport(L, p) {
  const a = incassiGiornalieri(L, p.dal, p.al);
  const b = incassiGiornalieri(L, p.cdal, p.cal);
  const tot = (x) => {
    const s = (k) => r2(x.reduce((t, g) => t + g[k], 0));
    const incassi = s('totale');
    const ordini = x.reduce((t, g) => t + g.ordini, 0);
    const rimborsi = s('rimborsi');
    return {
      tshirt: s('tshirt'), felpa: s('felpa'), spedizione: s('spedizione'), sconti: s('sconti'), incassi, rimborsi,
      ricavi: r2(incassi - rimborsi), ordini, pezzi: x.reduce((t, g) => t + g.pezzi, 0), scontrino: ordini ? r2(incassi / ordini) : 0, giorni: x.length,
    };
  };
  return {
    ...p,
    righe: a.map((g) => ({
      giorno: g.giorno, tshirt: g.tshirt, felpa: g.felpa, spedizione: g.spedizione, sconti: g.sconti, incassi: g.totale,
      rimborsi: g.rimborsi, ricavi: r2(g.totale - g.rimborsi), ordini: g.ordini, pezzi: g.pezzi, scontrino: g.ordini ? r2(g.totale / g.ordini) : 0,
    })),
    a: tot(a),
    b: tot(b),
  };
}

module.exports = {
  RANGES, PERIODS, NOME_CAT, resolveRange, resolvePeriod, libro, periodoReport, finestre, giorniFra, riconosciProvincia,
  vistaPanoramica, vistaIncassi, vistaClienti, vistaProdotti, vistaReport,
};
