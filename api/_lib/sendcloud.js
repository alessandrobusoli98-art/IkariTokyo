/*
 * Sendcloud: spedizioni dal conto di Unique Wear (integrazione API «IkariTokyo»).
 *
 * Come funziona:
 *   1. Ogni ordine pagato va in Sendcloud come ordine da evadere (API v3
 *      Orders, upsert su order_id = PaymentIntent Stripe): lo fa il webhook
 *      Stripe da solo, oppure il bottone «Invia a Sendcloud» in dashboard.
 *      Mandarlo non costa nulla: l'etichetta la crea chi spedisce, dal
 *      pannello Sendcloud, scegliendo il servizio Poste.
 *   2. Da lì Sendcloud chiama /api/corriere-webhook a ogni cambio di stato
 *      del pacco: tracking, stato e consegna finiscono nei metadati del
 *      PaymentIntent, come il resto della lavorazione (nessun database).
 *   3. Al primo passaggio al corriere l'ordine diventa «spedito» e parte
 *      l'email di spedizione al cliente (una volta sola).
 *
 * La vecchia API v2 per creare pacchi è chiusa ai conti nati dopo
 * il 13/04/2026: si usa la v3 per gli ordini; la v2 resta per leggere i pacchi.
 *
 * Variabili su Vercel:
 *   SENDCLOUD_PUBLIC_KEY, SENDCLOUD_SECRET_KEY   chiavi dell'integrazione API
 *   SENDCLOUD_INTEGRATION_ID                      id dell'integrazione (660003)
 *   SENDCLOUD_WEBHOOK_KEY                         «Webhook Signature Key» impostata
 *                                                 nell'integrazione su Sendcloud
 */
const crypto = require('crypto');
const { META, CARRIERS, SESSION_EXPAND, fetchItems, buildOrder } = require('./orders.js');
const { sendMail, shippedNotification, isMailConfigured } = require('./email.js');
const { riconosciProvincia } = require('./insights.js');
const { skuOf, productIdOf } = require('./sku.js');

const BASE = 'https://panel.sendcloud.sc/api';
const env = (k) => String(process.env[k] || '').trim();

const isConfigured = () => Boolean(env('SENDCLOUD_PUBLIC_KEY') && env('SENDCLOUD_SECRET_KEY') && /^\d+$/.test(env('SENDCLOUD_INTEGRATION_ID')));

async function sc(path, { method = 'GET', body } = {}) {
  const auth = Buffer.from(`${env('SENDCLOUD_PUBLIC_KEY')}:${env('SENDCLOUD_SECRET_KEY')}`).toString('base64');
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Basic ${auth}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const err = new Error(scError(data) || `Sendcloud ha risposto ${res.status}`);
    err.status = res.status >= 500 ? 502 : 400;
    err.sendcloud = res.status;
    throw err;
  }
  return data;
}

/* Il primo messaggio d'errore leggibile, v2 o v3. */
function scError(data) {
  if (!data) return '';
  if (Array.isArray(data.errors) && data.errors[0]) {
    const e = data.errors[0];
    const where = e.source && e.source.pointer ? ` (${String(e.source.pointer).replace(/^\/?\d*\/?/, '')})` : '';
    return `Sendcloud: ${e.detail || e.title || e.code}${where}`;
  }
  if (data.error && data.error.message) return `Sendcloud: ${data.error.message}`;
  return '';
}

/* ── Ordine → Sendcloud ─────────────────────────────────────── */

/* Pesi stimati per il pacco (kg): chi spedisce può correggerli in Sendcloud. */
const PESO = { tshirt: 0.25, felpa: 0.75, imballo: 0.1 };

/* «Via Roma 12/B» → via «Via Roma», civico «12/B». Se il numero non è chiaro resta tutto nella via. */
function dividiIndirizzo(riga) {
  const s = String(riga || '').trim().replace(/\s+/g, ' ');
  // Interno, scala, piano, km, presso…: troppo vario per dividerlo bene, lo interpreta Sendcloud.
  if (/\b(int|interno|scala|sc|piano|km|presso|c\/o|loc|località)\b\.?/i.test(s)) return { via: s, civico: '' };
  const m =/^(.*?[^\d\s,])[\s,]+(?:n\.?\s*|nr\.?\s*)?(\d{1,5}(?:\s?[a-zA-Z])?(?:\s?[/-]\s?[\w]{1,4})?)$/.exec(s);
  if (m && m[1].length >= 3) return { via: m[1].replace(/[,\s]+$/, ''), civico: m[2].replace(/\s+/g, '') };
  return { via: s, civico: '' };
}

/* Provincia ISO 3166-2 (IT-MI): obbligatoria per l'Italia; per USA, Canada e Australia lo stato. */
function codiceProvincia(address) {
  if (!address) return '';
  const paese = String(address.country || '').toUpperCase();
  if (paese === 'IT') {
    const p = riconosciProvincia(address.state);
    return p ? `IT-${p}` : '';
  }
  const st = String(address.state || '').trim().toUpperCase();
  if (['US', 'CA', 'AU'].includes(paese) && /^[A-Z]{2,3}$/.test(st)) return `${paese}-${st}`;
  return '';
}

const euro = (cents) => Math.round(cents || 0) / 100;
const price = (cents, cur) => ({ value: euro(cents), currency: cur || 'EUR' });

function orderNumber(sessionId) {
  return String(sessionId || '').replace(/^cs_(live|test)_/, '').slice(-8).toUpperCase();
}

/** L'ordine della dashboard nel formato Orders API v3. */
function orderPayload(order) {
  if (!order.paymentIntentId) throw Object.assign(new Error('Pagamento non trovato per questo ordine'), { status: 409 });
  const a = order.address;
  if (!a || !a.line1 || !a.city || !a.postal_code || !a.country) {
    throw Object.assign(new Error('Indirizzo di spedizione incompleto: completalo in Stripe prima di mandarlo a Sendcloud'), { status: 400 });
  }
  const cur = order.currency || 'EUR';
  const { via, civico } = dividiIndirizzo(a.line1);
  const provincia = codiceProvincia(a);
  if (String(a.country).toUpperCase() === 'IT' && !provincia) {
    throw Object.assign(new Error(`Provincia non riconosciuta («${a.state || 'vuota'}»): Sendcloud la richiede per l'Italia`), { status: 400 });
  }
  const peso = order.items.reduce((s, i) => s + (PESO[i.cat] || PESO.tshirt) * (i.qty || 1), PESO.imballo);
  const nome = order.shipName || order.customerName || 'Cliente';

  const shipping = {
    name: nome,
    address_line_1: via,
    ...(civico ? { house_number: civico } : {}),
    ...(a.line2 ? { address_line_2: String(a.line2) } : {}),
    postal_code: String(a.postal_code),
    city: String(a.city),
    ...(provincia ? { state_province_code: provincia } : {}),
    country_code: String(a.country).toUpperCase(),
    ...(order.customerEmail ? { email: order.customerEmail } : {}),
    ...(order.phone ? { phone_number: order.phone } : {}),
  };

  return {
    order_id: order.paymentIntentId,
    order_number: orderNumber(order.id),
    order_details: {
      integration: { id: Number(env('SENDCLOUD_INTEGRATION_ID')) },
      status: { code: 'da-spedire', message: 'Da spedire' },
      order_created_at: new Date(order.created * 1000).toISOString(),
      order_items: order.items.map((i, n) => ({
        item_id: `${order.paymentIntentId}-${n + 1}`,
        ...(i.productId ? { product_id: i.productId } : {}),
        ...(productIdOf(i) ? { sku: skuOf(productIdOf(i), i.size) } : {}),
        name: i.name,
        ...(i.size ? { description: `Taglia ${i.size}` } : {}),
        ...(i.image && /^https:\/\//.test(i.image) && i.productId ? { image_url: i.image } : {}),
        quantity: i.qty || 1,
        ...(i.unitAmount != null ? { unit_price: price(i.unitAmount, cur) } : {}),
        total_price: price(i.amountTotal, cur),
        measurement: { weight: { value: PESO[i.cat] || PESO.tshirt, unit: 'kg' } },
        ...(i.size ? { properties: { taglia: i.size } } : {}),
      })),
      ...(order.shipment && order.shipment.note ? { notes: order.shipment.note.slice(0, 450) } : {}),
    },
    payment_details: {
      total_price: price(order.total, cur),
      subtotal_price: price(order.subtotal, cur),
      estimated_shipping_price: price(order.shippingCost, cur),
      ...(order.discount ? { discount_granted: price(order.discount, cur) } : {}),
      status: { code: 'paid', message: 'Pagato' },
    },
    customer_details: {
      name: order.customerName || nome,
      ...(order.customerEmail ? { email: order.customerEmail } : {}),
      ...(order.phone ? { phone_number: order.phone } : {}),
    },
    shipping_address: shipping,
    shipping_details: {
      is_local_pickup: false,
      // Il nome della tariffa scelta alla cassa (Standard / Express): utile per le regole di spedizione.
      delivery_indicator: order.shippingLabel || 'Standard',
      measurement: { weight: { value: Math.round(peso * 1000) / 1000, unit: 'kg' } },
    },
  };
}

/** Crea o aggiorna l'ordine in Sendcloud. Restituisce l'id Sendcloud. */
async function pushOrder(order) {
  if (!isConfigured()) throw Object.assign(new Error('Sendcloud non configurato su Vercel'), { status: 503 });
  const res = await sc('/v3/orders', { method: 'POST', body: [orderPayload(order)] });
  const row = res && Array.isArray(res.data) ? res.data[0] : null;
  return row && row.id != null ? String(row.id) : '';
}

/** I pacchi creati per un ordine (API v2, sola lettura), dal più recente. */
async function parcelsFor(order) {
  const res = await sc(`/v2/parcels?order_number=${encodeURIComponent(orderNumber(order.id))}&limit=20`);
  const all = (res && res.parcels) || [];
  return all
    .filter((p) => !p.external_order_id || p.external_order_id === order.paymentIntentId)
    .sort((x, y) => (y.id || 0) - (x.id || 0));
}

/* ── Stati del pacco ────────────────────────────────────────── */

/* id Sendcloud → fase per la dashboard. «presa» = il corriere ha il pacco. */
const FASI = {
  999: ['etichetta', 'Etichetta da creare'],
  1001: ['etichetta', 'Etichetta in preparazione'],
  1002: ['problema', 'Etichetta non accettata dal corriere'],
  1000: ['pronta', 'Etichetta pronta, da consegnare al corriere'],
  1: ['pronta', 'Etichetta pronta, da consegnare al corriere'],
  13: ['pronta', 'Etichetta pronta, non ancora ritirata'],
  15: ['problema', 'Ritiro non riuscito'],
  3: ['viaggio', 'Affidato al corriere'],
  22: ['viaggio', 'Ritirato dal corriere'],
  5: ['viaggio', 'Smistato'],
  6: ['viaggio', 'Non smistato'],
  7: ['viaggio', 'In smistamento'],
  62990: ['viaggio', 'Al centro di smistamento'],
  91: ['viaggio', 'In viaggio'],
  62989: ['viaggio', 'In dogana'],
  4: ['viaggio', 'Consegna in ritardo'],
  62993: ['viaggio', 'Modalità di consegna cambiata'],
  62994: ['viaggio', 'Data di consegna cambiata'],
  62995: ['viaggio', 'Indirizzo di consegna cambiato'],
  92: ['consegna', 'In consegna oggi'],
  12: ['ritiro', 'In attesa di ritiro da parte del cliente'],
  11: ['consegnato', 'Consegnato'],
  93: ['consegnato', 'Ritirato dal cliente'],
  8: ['problema', 'Tentativo di consegna fallito'],
  80: ['problema', 'Impossibile consegnare'],
  62991: ['problema', 'Rifiutato dal destinatario'],
  62992: ['problema', 'Rimandato al mittente'],
  62996: ['problema', 'Eccezione del corriere'],
  62997: ['problema', 'Indirizzo non valido'],
  2000: ['annullata', 'Spedizione annullata'],
  1998: ['annullata', 'Spedizione annullata'],
  1999: ['annullata', 'Annullamento richiesto'],
  2001: ['annullata', 'Annullamento in corso'],
  94: ['problema', 'Annullamento non riuscito'],
};
const PRIMA_DEL_CORRIERE = new Set(['etichetta', 'pronta', 'annullata']);
const PRE_CORRIERE_IDS = new Set([999, 1001, 1002, 1000, 1, 13, 15, 94]);

function fase(statusId, message) {
  const f = FASI[statusId];
  if (f) return { fase: f[0], testo: f[1] };
  return { fase: 'viaggio', testo: message || 'Aggiornamento dal corriere' };
}

/* Il corriere di Sendcloud tra quelli della dashboard. */
function corriere(code) {
  const c = String(code || '').toLowerCase();
  if (c.startsWith('poste')) return 'poste';
  if (c.startsWith('inpost')) return 'inpost';
  if (c.startsWith('brt')) return 'brt';
  if (c.startsWith('gls')) return 'gls';
  if (c.startsWith('sda')) return 'sda';
  if (c.startsWith('dhl')) return 'dhl';
  if (c.startsWith('ups')) return 'ups';
  if (c.startsWith('fedex')) return 'fedex';
  return 'altro';
}

/**
 * Dal pacco Sendcloud ai metadati da scrivere sul PaymentIntent.
 * `meta` sono i metadati attuali; `quando` è il momento del cambio di stato
 * presso il corriere (ms), per scartare gli aggiornamenti arrivati in ritardo.
 * Restituisce { metadata, appenaSpedito, vecchio } (vecchio = da ignorare).
 */
function aggiornamento(parcel, meta, quando) {
  const m = meta || {};
  const statusId = Number(parcel.status && parcel.status.id);
  const message = String((parcel.status && parcel.status.message) || '');
  const ts = Number(quando) || 0;
  const prima = Number(m[META.scStatusTs] || 0);
  const stessoPacco = String(m[META.scParcel] || '') === String(parcel.id);
  if (stessoPacco && ts && prima && ts < prima) return { metadata: {}, appenaSpedito: false, vecchio: true };

  const { fase: f, testo } = fase(statusId, message);
  const ora = new Date().toISOString();
  const metadata = {
    [META.scParcel]: String(parcel.id || ''),
    [META.scStatusId]: String(statusId || ''),
    [META.scStatus]: testo.slice(0, 120),
    [META.scStatusAt]: ts ? new Date(ts).toISOString() : ora,
    ...(ts ? { [META.scStatusTs]: String(ts) } : {}),
  };
  const tracking = String(parcel.tracking_number || '').trim();
  if (tracking) {
    const key = corriere(parcel.carrier && parcel.carrier.code);
    metadata[META.tracking] = tracking.slice(0, 60);
    metadata[META.carrier] = key;
    if (key === 'altro' && parcel.carrier && parcel.carrier.name) metadata[META.carrierName] = String(parcel.carrier.name).slice(0, 60);
    const url = String(parcel.tracking_url || '');
    if (/^https:\/\//i.test(url) && url.length <= 500) metadata[META.trackingUrl] = url;
    else if (CARRIERS[key] && CARRIERS[key].url) metadata[META.trackingUrl] = CARRIERS[key].url(tracking);
  }

  let appenaSpedito = false;
  const presoDalCorriere = !PRIMA_DEL_CORRIERE.has(f) && !PRE_CORRIERE_IDS.has(statusId) && statusId !== 1337;
  if (presoDalCorriere && m[META.status] !== 'spedito') {
    metadata[META.status] = 'spedito';
    metadata[META.shippedAt] = metadata[META.scStatusAt];
    metadata[META.shippedBy] = 'Sendcloud';
    appenaSpedito = true;
  }
  if (f === 'consegnato' && !m[META.deliveredAt]) metadata[META.deliveredAt] = metadata[META.scStatusAt];
  // Pacco annullato prima di partire: l'ordine torna da spedire, si potrà rifare l'etichetta.
  if (f === 'annullata' && m[META.shippedBy] === 'Sendcloud' && !m[META.deliveredAt]) {
    Object.assign(metadata, { [META.status]: '', [META.shippedAt]: '', [META.shippedBy]: '' });
  }
  return { metadata, appenaSpedito, vecchio: false };
}

/** L'ordine completo a partire dal PaymentIntent (per l'email). */
async function ordineDaPagamento(stripe, piId) {
  const found = await stripe.checkout.sessions.list({
    payment_intent: piId, limit: 1, expand: SESSION_EXPAND.map((e) => 'data.' + e),
  });
  const session = found && found.data && found.data[0];
  return session ? buildOrder(session, await fetchItems(stripe, session.id)) : null;
}

/* Un pacco alla volta per pagamento: due webhook ravvicinati non mandano due email. */
const inCorso = new Map();

/**
 * Applica lo stato di un pacco Sendcloud al PaymentIntent e, la prima volta
 * che il corriere lo prende, manda l'email di spedizione al cliente.
 */
async function applicaPacco(stripe, piId, parcel, quando) {
  const prima = inCorso.get(piId) || Promise.resolve();
  const lavoro = prima.catch(() => {}).then(async () => {
    const pi = await stripe.paymentIntents.retrieve(piId);
    const { metadata, appenaSpedito, vecchio } = aggiornamento(parcel, pi.metadata, quando);
    if (vecchio) return { cambiato: false, emailSent: false };
    await stripe.paymentIntents.update(piId, { metadata });
    let emailSent = false;
    if (appenaSpedito && !(pi.metadata || {})[META.shippedEmail] && isMailConfigured()) {
      const order = await ordineDaPagamento(stripe, piId);
      if (order && order.status === 'spedito' && order.customerEmail) {
        emailSent = await sendMail(shippedNotification(order));
        if (emailSent) await stripe.paymentIntents.update(piId, { metadata: { [META.shippedEmail]: new Date().toISOString() } });
      }
    }
    return { cambiato: true, emailSent };
  });
  inCorso.set(piId, lavoro);
  try { return await lavoro; } finally { if (inCorso.get(piId) === lavoro) inCorso.delete(piId); }
}

/* ── Firma del webhook ──────────────────────────────────────── */

/** HMAC-SHA256 esadecimale del corpo grezzo, con la Webhook Signature Key (o, in mancanza, la Secret Key). */
function firmaValida(raw, header) {
  const ricevuta = String(header || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(ricevuta)) return false;
  const chiavi = [env('SENDCLOUD_WEBHOOK_KEY'), env('SENDCLOUD_SECRET_KEY')].filter(Boolean);
  const b = Buffer.from(ricevuta, 'hex');
  return chiavi.some((k) => {
    const a = crypto.createHmac('sha256', k).update(raw).digest();
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  });
}

module.exports = {
  applicaPacco, ordineDaPagamento, isConfigured, pushOrder, parcelsFor, orderPayload, aggiornamento, fase, firmaValida, dividiIndirizzo, codiceProvincia, orderNumber, FASI,
};
