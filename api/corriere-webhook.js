/*
 * Webhook Sendcloud: https://www.ikaritokyo.it/api/corriere-webhook
 *
 * Sendcloud lo chiama a ogni cambio di stato di un pacco dell'integrazione
 * «IkariTokyo» (etichetta creata, ritirato, in viaggio, consegnato…).
 * Lo stato finisce sul PaymentIntent dell'ordine e si vede in /dashboard;
 * al primo passaggio al corriere parte l'email di spedizione al cliente.
 *
 * Si accettano solo richieste firmate: HMAC-SHA256 del corpo grezzo
 * nell'intestazione Sendcloud-Signature (chiave SENDCLOUD_WEBHOOK_KEY).
 *
 * Risposte: 200 se elaborato o da ignorare, 401 firma non valida,
 * 500 errore temporaneo (Sendcloud riprova fino a 10 volte).
 */
const Stripe = require('stripe');
const sendcloud = require('./_lib/sendcloud.js');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const PI = /^pi_[A-Za-z0-9]{10,200}$/;

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      const b = Buffer.isBuffer(c) ? c : Buffer.from(c);
      size += b.length;
      if (size > 1024 * 1024) { reject(new Error('Corpo troppo grande')); req.destroy(); return; }
      chunks.push(b);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* Il pagamento dell'ordine: dall'id che mandiamo noi a Sendcloud, altrimenti dal numero d'ordine. */
async function pagamentoDelPacco(parcel) {
  const ext = String(parcel.external_order_id || '');
  if (PI.test(ext)) return ext;
  const numero = String(parcel.order_number || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{8}$/.test(numero)) return '';
  const sessions = await stripe.checkout.sessions.list({ status: 'complete', limit: 100 }).autoPagingToArray({ limit: 1000 });
  const s = sessions.find((x) => sendcloud.orderNumber(x.id) === numero);
  return s && typeof s.payment_intent === 'string' ? s.payment_intent : '';
}

const handler = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let raw;
  try {
    raw = await readRawBody(req);
  } catch {
    return res.status(413).json({ error: 'Richiesta non valida' });
  }
  if (!sendcloud.firmaValida(raw, req.headers['sendcloud-signature'])) {
    console.error('[corriere] firma non valida');
    return res.status(401).json({ error: 'Firma non valida' });
  }

  let event;
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'JSON non valido' });
  }
  const action = String((event && event.action) || '');

  if (action === 'test_webhook') {
    console.log('[corriere] webhook di prova ricevuto');
    return res.status(200).json({ ok: true, test: true });
  }
  if (action !== 'parcel_status_changed' || !event.parcel || !event.parcel.id) {
    return res.status(200).json({ ok: true, ignorato: action || 'sconosciuto' });
  }

  const parcel = event.parcel;
  try {
    if (parcel.is_return) return res.status(200).json({ ok: true, ignorato: 'reso' });
    const piId = await pagamentoDelPacco(parcel);
    if (!piId) {
      console.warn('[corriere] pacco senza ordine noto', parcel.id, parcel.order_number || '');
      return res.status(200).json({ ok: true, ignorato: 'ordine sconosciuto' });
    }
    const r = await sendcloud.applicaPacco(stripe, piId, parcel, event.carrier_status_change_timestamp);
    console.log('[corriere]', JSON.stringify({
      pacco: parcel.id, ordine: parcel.order_number, stato: parcel.status && parcel.status.id,
      tracking: parcel.tracking_number || '', cambiato: r.cambiato, email: r.emailSent,
    }));
    return res.status(200).json({ ok: true });
  } catch (err) {
    if (err && err.statusCode === 404) {
      console.warn('[corriere] pagamento non trovato in Stripe', parcel.id, parcel.external_order_id || '');
      return res.status(200).json({ ok: true, ignorato: 'ordine sconosciuto' });
    }
    console.error('[corriere] errore', parcel.id, err && err.message);
    // Errore di Stripe o temporaneo: 500 così Sendcloud riprova.
    return res.status(500).json({ error: 'Errore temporaneo' });
  }
};

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
