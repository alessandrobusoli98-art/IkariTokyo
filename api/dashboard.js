/*
 * API della dashboard ordini (/dashboard).
 *
 *   GET  ?op=session   → 200 { email } se il cookie è valido, altrimenti 401
 *   GET  ?op=orders    → tutti gli ordini pagati, letti da Stripe
 *   POST ?op=login     { email, password }
 *   POST ?op=logout
 *   POST ?op=ship      { id, carrier, tracking, trackingUrl?, notify }
 *   POST ?op=unship    { id }
 *   POST ?op=note      { id, note }
 *   POST ?op=delay     { id, discount }  → email di scuse per il ritardo,
 *                        con un codice sconto del 15% monouso se discount
 *   POST ?op=refund-email { id }  → email di rimborso (ordine rimborsato)
 *   POST ?op=test-emails { to, solo? }  → tutte le email con un ordine d'esempio
 *                        (solo: 'fornitore' → solo quella al fornitore)
 *   POST ?op=supplier-email { id }  → (ri)manda al fornitore SKU, mockup e grafiche
 *   POST ?op=catalog-email { conferma: 'invia', to? } → catalogo completo al fornitore
 *        (file SKU + tutte le grafiche, in più email); to: altro destinatario
 *   POST ?op=sendcloud-send { id }    → manda (o aggiorna) l'ordine in Sendcloud
 *   POST ?op=sendcloud-refresh { id } → rilegge da Sendcloud lo stato del pacco
 *        (di solito non serve: lo aggiorna da solo /api/corriere-webhook)
 *
 *   Analytics (come nel gestionale Kaioken, senza la cucina): basta l'accesso.
 *   GET  ?op=analytics&vista=panoramica|incassi|clienti|prodotti|report
 *                      [&period=today|week|month|all] [&r=7|14|30|90]
 *                      [&dal&al&cdal&cal=AAAA-MM-GG]
 *   POST ?op=analytics-goal { obiettivo }  → obiettivo mensile degli incassi
 *
 * Accesso con email e password. Gli account stanno in DASHBOARD_USERS su
 * Vercel, uno per riga o separati da «;», nel formato
 *     email:saltHex:hashHex       (hash = scrypt(password, salt), 32 byte)
 * Le righe si generano con `node _src/dashboard-user.js email [password]`:
 * le password in chiaro non finiscono mai su Vercel né nel repository.
 * Il cookie di sessione porta l'email ed è firmato con DASHBOARD_SECRET.
 * Togliendo un account dalla lista le sue sessioni decadono subito;
 * cambiando DASHBOARD_SECRET decadono quelle di tutti.
 * Senza le due variabili la dashboard resta chiusa.
 */
const crypto = require('crypto');
const Stripe = require('stripe');
const { CARRIERS, META, SESSION_EXPAND, fetchItems, buildOrder } = require('./_lib/orders.js');
const sendcloud = require('./_lib/sendcloud.js');
const fornitore = require('./_lib/fornitore.js');
const {
  sendMail, shippedNotification, delayNotification, refundNotification, isMailConfigured, sendTestEmails,
} = require('./_lib/email.js');
const insights = require('./_lib/insights.js');
const catalogo = require('./products.data.js');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

const COOKIE = 'ikari_dash';
const SESSION_DAYS = 30;
const SESSION_ID = /^cs_(live|test)_[A-Za-z0-9]{10,200}$/;

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const EMAIL = /^[^\s@:;]+@[^\s@:;]+\.[^\s@:;]+$/;

const secret = () => String(process.env.DASHBOARD_SECRET || '');

/* ── Account ──────────────────────────────────────────────────── */
let usersCache = { raw: null, map: new Map() };
function users() {
  const raw = String(process.env.DASHBOARD_USERS || '');
  if (usersCache.raw === raw) return usersCache.map;
  const map = new Map();
  for (const line of raw.split(/[;\n]+/)) {
    const [email, salt, hash] = line.trim().split(':');
    if (!email || !EMAIL.test(email) || !/^[0-9a-f]{32,}$/i.test(salt || '') || !/^[0-9a-f]{64}$/i.test(hash || '')) continue;
    map.set(email.toLowerCase(), { salt: Buffer.from(salt, 'hex'), hash: Buffer.from(hash, 'hex') });
  }
  usersCache = { raw, map };
  return map;
}
const configured = () => secret().length >= 32 && users().size > 0;

function scrypt(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key)));
  });
}
const DUMMY_SALT = crypto.randomBytes(16);

/* Restituisce l'email dell'account se email e password corrispondono. */
async function checkLogin(email, password) {
  const user = users().get(email);
  // Anche per un'email sconosciuta si calcola un hash: i tempi di risposta non la rivelano.
  const key = await scrypt(password, user ? user.salt : DUMMY_SALT);
  return user && crypto.timingSafeEqual(key, user.hash) ? email : null;
}

/* ── Sessione ─────────────────────────────────────────────────── */
function sign(email, exp) {
  return crypto.createHmac('sha256', secret()).update(`ikari-dashboard-v2|${email}|${exp}`).digest('base64url');
}
function makeToken(email) {
  const exp = Date.now() + SESSION_DAYS * 86400e3;
  return `${Buffer.from(email).toString('base64url')}.${exp}.${sign(email, exp)}`;
}
function readCookie(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return '';
}
/* L'email di chi ha aperto la sessione, oppure null. */
function sessionUser(req) {
  if (!configured()) return null;
  const [who, exp, mac] = readCookie(req, COOKIE).split('.');
  if (!who || !exp || !mac || !/^\d+$/.test(exp) || Number(exp) < Date.now()) return null;
  const email = Buffer.from(who, 'base64url').toString('utf8');
  if (!users().has(email)) return null;
  const a = Buffer.from(mac);
  const b = Buffer.from(sign(email, exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? email : null;
}
function setCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie',
    `${COOKIE}=${value}; Path=/api/dashboard; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`);
}

/* Freno ai tentativi di accesso, per indirizzo e per account (memoria dell'istanza). */
const tentativi = new Map();
function troppiTentativi(chiave, max) {
  const ora = Date.now();
  const finestra = 15 * 60 * 1000;
  const recenti = (tentativi.get(chiave) || []).filter((t) => ora - t < finestra);
  recenti.push(ora);
  tentativi.set(chiave, recenti);
  if (tentativi.size > 1000) {
    for (const [k, v] of tentativi) if (v.every((t) => ora - t >= finestra)) tentativi.delete(k);
  }
  return recenti.length > max;
}

/* ── Ordini ───────────────────────────────────────────────────── */
const EXPAND = SESSION_EXPAND;

const isPaid = (s) => s.payment_status === 'paid' || s.payment_status === 'no_payment_required';

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

async function listOrders() {
  const sessions = await stripe.checkout.sessions
    .list({ status: 'complete', limit: 100, expand: EXPAND.map((e) => 'data.' + e) })
    .autoPagingToArray({ limit: 2000 });
  const paid = sessions.filter(isPaid);
  return mapLimit(paid, 6, async (s) => buildOrder(s, await fetchItems(stripe, s.id)));
}

async function loadOrder(id) {
  const session = await stripe.checkout.sessions.retrieve(id, { expand: EXPAND });
  if (!isPaid(session)) throw Object.assign(new Error('Ordine non pagato'), { status: 404 });
  const piId = session.payment_intent && session.payment_intent.id;
  if (!piId) throw Object.assign(new Error('Pagamento non trovato per questo ordine'), { status: 409 });
  return { session, order: buildOrder(session, await fetchItems(stripe, id)), piId };
}

async function saveMeta(piId, metadata) {
  await stripe.paymentIntents.update(piId, { metadata });
}

const clip = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

async function reload(id) {
  return (await loadOrder(id)).order;
}

async function ship(body, user) {
  const { order, piId } = await loadOrder(body.id);
  const carrier = CARRIERS[body.carrier] ? body.carrier : '';
  if (!carrier) throw Object.assign(new Error('Scegli il corriere'), { status: 400 });
  const tracking = clip(body.tracking, 60).replace(/\s+/g, '');
  if (tracking && !/^[A-Za-z0-9-]{4,60}$/.test(tracking)) {
    throw Object.assign(new Error('Numero di spedizione non valido (solo lettere, cifre e trattini)'), { status: 400 });
  }
  let trackingUrl = clip(body.trackingUrl, 400);
  if (trackingUrl && !/^https:\/\/[^\s"<>]+$/i.test(trackingUrl)) {
    throw Object.assign(new Error('Il link di tracciamento deve iniziare con https://'), { status: 400 });
  }
  if (!trackingUrl && tracking && CARRIERS[carrier].url) trackingUrl = CARRIERS[carrier].url(tracking);

  const shippedAt = order.shipment.shippedAt || new Date().toISOString();
  await saveMeta(piId, {
    [META.status]: 'spedito',
    [META.carrier]: carrier,
    [META.tracking]: tracking,
    [META.trackingUrl]: trackingUrl,
    [META.shippedAt]: shippedAt,
    [META.shippedBy]: clip(user, 200),
  });

  let emailSent = false;
  if (body.notify === true && order.customerEmail) {
    const updated = {
      ...order,
      shipment: { ...order.shipment, carrier, carrierName: CARRIERS[carrier].name, tracking, trackingUrl },
    };
    emailSent = await sendMail(shippedNotification(updated));
    if (emailSent) await saveMeta(piId, { [META.shippedEmail]: new Date().toISOString() });
  }
  return { order: await reload(body.id), emailSent };
}

async function unship(body) {
  const { piId } = await loadOrder(body.id);
  // Stringa vuota = Stripe cancella la chiave.
  await saveMeta(piId, {
    [META.status]: '', [META.carrier]: '', [META.tracking]: '',
    [META.trackingUrl]: '', [META.shippedAt]: '', [META.shippedEmail]: '', [META.shippedBy]: '',
  });
  return { order: await reload(body.id) };
}

/* ── Fornitore ──────────────────────────────────────────────── */
async function supplierEmail(body) {
  const { order, piId } = await loadOrder(body.id);
  if (!fornitore.isSupplierOn()) throw Object.assign(new Error('Email al fornitore spenta (SUPPLIER_EMAIL=0)'), { status: 400 });
  if (!isMailConfigured()) throw Object.assign(new Error('Email spente: mancano RESEND_API_KEY e SMTP_PASS'), { status: 503 });
  const r = await fornitore.inviaFornitore(order);
  if (r.inviate > 0) await saveMeta(piId, { [META.supplierEmail]: new Date().toISOString() });
  return { order: await reload(body.id), inviate: r.inviate, totale: r.totale, to: fornitore.supplierTo() };
}

/* ── Sendcloud ────────────────────────────────────────────────── */
async function sendcloudSend(body) {
  const { order, piId } = await loadOrder(body.id);
  if (order.status === 'rimborsato') throw Object.assign(new Error('Ordine rimborsato: niente da spedire'), { status: 400 });
  try {
    const scId = await sendcloud.pushOrder(order);
    await saveMeta(piId, { [META.scOrder]: scId, [META.scSentAt]: new Date().toISOString(), [META.scError]: '' });
  } catch (err) {
    if (err && err.sendcloud) await saveMeta(piId, { [META.scError]: clip(err.message, 450) }).catch(() => {});
    throw err;
  }
  return { order: await reload(body.id) };
}

async function sendcloudRefresh(body) {
  const { order, piId } = await loadOrder(body.id);
  const parcels = await sendcloud.parcelsFor(order);
  if (!parcels.length) return { order, trovato: false, emailSent: false };
  const parcel = parcels[0];
  // Dalla lettura diretta non c'è l'ora del corriere: vale come aggiornamento più recente.
  const r = await sendcloud.applicaPacco(stripe, piId, parcel, 0);
  return { order: await reload(body.id), trovato: true, emailSent: r.emailSent };
}

/* ── Codice sconto per le scuse ───────────────────────────────── */
const DELAY_COUPON = 'IKARI-SCUSE-15';
const DELAY_PERCENT = 15;

/* Un solo coupon Stripe (15%) e, per ogni ordine, un codice monouso
 * (max_redemptions: 1): usato una volta, Stripe lo rifiuta per sempre. */
async function ensureDelayCoupon() {
  try {
    return await stripe.coupons.retrieve(DELAY_COUPON);
  } catch (err) {
    if (err && err.statusCode !== 404) throw err;
    return stripe.coupons.create({
      id: DELAY_COUPON, percent_off: DELAY_PERCENT, duration: 'once', name: `Scuse per il ritardo −${DELAY_PERCENT}%`,
    });
  }
}
async function createDelayCode(orderId) {
  await ensureDelayCoupon();
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // niente 0/O e 1/I: si legge senza dubbi
  for (let tentativo = 0; tentativo < 3; tentativo++) {
    const code = 'SCUSA15-' + Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
    try {
      await stripe.promotionCodes.create({
        coupon: DELAY_COUPON, code, max_redemptions: 1, metadata: { ikari_order: orderId },
      });
      return code;
    } catch (err) {
      if (!(err && err.code === 'resource_already_exists')) throw err;
    }
  }
  throw new Error('Non riesco a creare il codice sconto');
}

/* Il codice è ancora utilizzabile? (attivo e mai usato) */
async function codeStillValid(code) {
  const found = await stripe.promotionCodes.list({ code, limit: 1 });
  const promo = found && found.data && found.data[0];
  return Boolean(promo && promo.active && promo.times_redeemed < (promo.max_redemptions || 1));
}

async function delay(body) {
  const { order, piId } = await loadOrder(body.id);
  if (!order.customerEmail) throw Object.assign(new Error('Questo ordine non ha un\'email cliente'), { status: 400 });
  if (!isMailConfigured()) throw Object.assign(new Error('Email spente: mancano RESEND_API_KEY e SMTP_PASS'), { status: 503 });
  let code = '';
  if (body.discount === true) {
    // Reinviando la mail si ripete lo stesso codice finché non è stato usato;
    // un codice già usato (o disattivato) non si rimanda mai: se ne crea uno nuovo.
    const previous = order.shipment.delayCode;
    code = previous && await codeStillValid(previous) ? previous : await createDelayCode(order.id);
    if (code !== previous) await saveMeta(piId, { [META.delayCode]: code });
  }
  const emailSent = await sendMail(delayNotification(order, code, DELAY_PERCENT));
  if (emailSent) await saveMeta(piId, { [META.delayEmail]: new Date().toISOString() });
  return { order: await reload(body.id), emailSent, code };
}

async function refundEmail(body) {
  const { order, piId } = await loadOrder(body.id);
  if (!(order.refunded > 0)) throw Object.assign(new Error('Questo ordine non risulta rimborsato su Stripe'), { status: 400 });
  if (!order.customerEmail) throw Object.assign(new Error('Questo ordine non ha un\'email cliente'), { status: 400 });
  const emailSent = await sendMail(refundNotification(order));
  if (emailSent) await saveMeta(piId, { [META.refundEmail]: new Date().toISOString() });
  return { order: await reload(body.id), emailSent };
}

async function note(body) {
  const { piId } = await loadOrder(body.id);
  await saveMeta(piId, { [META.note]: clip(body.note, 450) });
  return { order: await reload(body.id) };
}

/* ── Analytics ────────────────────────────────────────────────── */
/* Obiettivo mensile: senza database sta nei metadati di un prodotto Stripe
 * archiviato, che non compare mai in vendita. */
const SETTINGS_PRODUCT = 'ikari_dashboard_settings';
const GOAL_KEY = 'obiettivo_incassi_mese';
async function readGoal() {
  try {
    const p = await stripe.products.retrieve(SETTINGS_PRODUCT);
    return Number((p.metadata && p.metadata[GOAL_KEY]) || 0) || 0;
  } catch (err) {
    if (err && err.statusCode === 404) return 0;
    throw err;
  }
}
async function saveGoal(valore) {
  const metadata = { [GOAL_KEY]: valore ? String(valore) : '' };
  try {
    await stripe.products.update(SETTINGS_PRODUCT, { metadata });
  } catch (err) {
    if (!(err && err.statusCode === 404)) throw err;
    await stripe.products.create({
      id: SETTINGS_PRODUCT, name: 'Impostazioni dashboard (non in vendita)', active: false, metadata,
    });
  }
}

/* Ordini e rimborsi, tenuti per qualche secondo: passando da una vista
 * all'altra non si rilegge tutto Stripe. */
let libroCache = { at: 0, libro: null };
async function caricaLibro() {
  if (libroCache.libro && Date.now() - libroCache.at < 20_000) return libroCache.libro;
  const [orders, refunds] = await Promise.all([
    listOrders(),
    stripe.refunds.list({ limit: 100 }).autoPagingToArray({ limit: 5000 }).catch((err) => {
      // Senza l'elenco i rimborsi contano nel giorno dell'ordine: meglio che non contarli.
      console.error('[dashboard] rimborsi non letti:', err && err.message);
      return null;
    }),
  ]);
  const l = insights.libro(orders, refunds || []);
  libroCache = { at: Date.now(), libro: l };
  return l;
}

async function analytics(q) {
  const vista = String(q.vista || 'panoramica');
  const L = await caricaLibro();
  if (vista === 'panoramica') return insights.vistaPanoramica(L, insights.resolvePeriod(q.period));
  if (vista === 'incassi') return insights.vistaIncassi(L, insights.resolveRange(q.r), await readGoal());
  if (vista === 'clienti') return insights.vistaClienti(L, insights.resolveRange(q.r));
  if (vista === 'prodotti') return insights.vistaProdotti(L, insights.resolveRange(q.r), catalogo);
  if (vista === 'report') return insights.vistaReport(L, insights.periodoReport(q));
  throw Object.assign(new Error('Vista sconosciuta'), { status: 400 });
}

/* ── Handler ──────────────────────────────────────────────────── */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const op = String((req.query && req.query.op) || '');

  if (!configured()) {
    return res.status(503).json({ error: 'Dashboard non configurata: mancano DASHBOARD_USERS e DASHBOARD_SECRET su Vercel.' });
  }

  if (req.method === 'POST') {
    // Oltre a SameSite=Strict: un form di un altro sito non può aggiungere questa intestazione.
    if (req.headers['x-ikari-dashboard'] !== '1') return res.status(403).json({ error: 'Richiesta non valida' });
  }

  try {
    if (req.method === 'POST' && op === 'login') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
      const pass = typeof body.password === 'string' ? body.password.slice(0, 200) : '';
      const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ignoto';
      if (troppiTentativi('ip:' + ip, 8) || (email && troppiTentativi('email:' + email, 5))) {
        return res.status(429).json({ error: 'Troppi tentativi: riprova fra qualche minuto.' });
      }
      const user = email && pass ? await checkLogin(email, pass) : null;
      if (!user) return res.status(401).json({ error: 'Email o password non corretti.' });
      console.log('[dashboard] accesso', user);
      setCookie(res, makeToken(user), SESSION_DAYS * 86400);
      return res.status(200).json({ ok: true, email: user });
    }
    if (req.method === 'POST' && op === 'logout') {
      setCookie(res, '', 0);
      return res.status(200).json({ ok: true });
    }

    const user = sessionUser(req);
    if (!user) return res.status(401).json({ error: 'Accesso richiesto' });

    if (req.method === 'GET' && op === 'session') return res.status(200).json({ ok: true, email: user });

    if (req.method === 'GET' && op === 'orders') {
      const orders = await listOrders();
      return res.status(200).json({
        orders,
        mailConfigured: isMailConfigured(),
        carriers: Object.fromEntries(Object.entries(CARRIERS).map(([k, v]) => [k, v.name])),
        sendcloud: sendcloud.isConfigured(),
        supplier: fornitore.supplierTo(),
        generatedAt: new Date().toISOString(),
      });
    }

    if (op.startsWith('analytics')) {
      if (req.method === 'POST' && op === 'analytics-goal') {
        const grezzo = String((req.body && req.body.obiettivo) ?? '').trim().replace(/\./g, '').replace(',', '.');
        if (grezzo === '') {
          await saveGoal(0);
          return res.status(200).json({ ok: true, obiettivo: null });
        }
        const valore = Number(grezzo);
        if (!Number.isFinite(valore) || valore <= 0 || valore > 10_000_000) {
          return res.status(400).json({ error: 'Scrivi un importo in euro, per esempio 5000.' });
        }
        const v = Math.round(valore * 100) / 100;
        await saveGoal(v);
        return res.status(200).json({ ok: true, obiettivo: v });
      }
      if (req.method === 'GET' && op === 'analytics') {
        return res.status(200).json({ dati: await analytics(req.query || {}), generatedAt: new Date().toISOString() });
      }
      return res.status(404).json({ error: 'Operazione sconosciuta' });
    }

    if (req.method === 'POST' && op === 'catalog-email') {
      // Invio una tantum e pesante (~85 MB in più email): parte solo con conferma esplicita.
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (body.conferma !== 'invia') return res.status(400).json({ error: "Manca { conferma: 'invia' }" });
      const to = typeof body.to === 'string' && body.to.trim() ? body.to.trim() : fornitore.supplierTo();
      if (!to || to.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ error: 'Destinatario non valido' });
      }
      if (!isMailConfigured()) return res.status(503).json({ error: 'Email spente: mancano RESEND_API_KEY e SMTP_PASS su Vercel.' });
      const msgs = await fornitore.messaggiCatalogo(to);
      const esiti = [];
      for (const m of msgs) esiti.push({ subject: m.subject, allegati: m.attachments.length, inviata: Boolean(await sendMail(m)) });
      console.log('[dashboard] catalogo al fornitore', to, esiti.filter((e) => e.inviata).length + '/' + esiti.length);
      return res.status(200).json({ to, inviate: esiti.filter((e) => e.inviata).length, totale: esiti.length, esiti });
    }

    if (req.method === 'POST' && op === 'test-emails') {
      const to = req.body && typeof req.body.to === 'string' ? req.body.to.trim() : '';
      if (to.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
        return res.status(400).json({ error: 'Indirizzo email non valido' });
      }
      if (!isMailConfigured()) return res.status(503).json({ error: 'Email spente: mancano RESEND_API_KEY e SMTP_PASS su Vercel.' });
      // { solo: 'fornitore' } = solo l'anteprima dell'email al fornitore.
      const soloFornitore = req.body && req.body.solo === 'fornitore';
      const base = soloFornitore ? { sent: 0, total: 0 } : await sendTestEmails(to);
      // Più l'email al fornitore, con mockup e grafiche dell'ordine d'esempio.
      let f = { inviate: 0, totale: 0 };
      try {
        const { sampleOrder } = require('./_lib/email.js');
        const msgs = await fornitore.messaggiFornitore(sampleOrder(), to);
        for (const m of msgs) if (await sendMail({ ...m, subject: `[PROVA] ${m.subject}` })) f.inviate++;
        f.totale = msgs.length;
      } catch (err) { console.error('[dashboard] prova fornitore', err.message); }
      return res.status(200).json({ sent: base.sent + f.inviate, total: base.total + f.totale });
    }

    if (req.method === 'POST' && ['ship', 'unship', 'note', 'delay', 'refund-email', 'sendcloud-send', 'sendcloud-refresh', 'supplier-email'].includes(op)) {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (typeof body.id !== 'string' || !SESSION_ID.test(body.id)) {
        return res.status(400).json({ error: 'Ordine non valido' });
      }
      const run = { ship: () => ship(body, user), unship: () => unship(body), note: () => note(body),
        delay: () => delay(body), 'refund-email': () => refundEmail(body),
        'supplier-email': () => supplierEmail(body),
        'sendcloud-send': () => sendcloudSend(body), 'sendcloud-refresh': () => sendcloudRefresh(body) };
      const result = await run[op]();
      return res.status(200).json(result);
    }

    return res.status(404).json({ error: 'Operazione sconosciuta' });
  } catch (err) {
    const status = err && err.status ? err.status : (err && err.statusCode === 404 ? 404 : 500);
    console.error('[dashboard]', op, err && err.message);
    const msg = status === 500 ? 'Errore nel leggere Stripe. Riprova tra poco.'
      : status === 502 ? 'Sendcloud non risponde. Riprova tra poco.' : err.message;
    return res.status(status).json({ error: msg });
  }
};
