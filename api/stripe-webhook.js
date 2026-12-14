/*
 * Stripe webhook — conferma affidabile degli ordini.
 *
 * Su `checkout.session.completed` (solo se pagato):
 *   1. registra l'ordine nei log di Vercel (sempre);
 *   2. manda la conferma al CLIENTE e l'avviso al NEGOZIO (SMTP IONOS,
 *      da info@ikaritokyo.it), con la taglia di ogni articolo;
 *   3. manda l'ordine a Sendcloud, tra quelli da evadere (salvo
 *      SENDCLOUD_AUTO=0): il tracciamento torna poi da /api/corriere-webhook;
 *   4. manda al fornitore (ordini@uniquewear.eu) SKU, mockup e grafiche,
 *      una volta sola per ordine (segno sul PaymentIntent).
 *
 * A differenza del redirect a success.html, questo arriva SEMPRE quando il
 * pagamento va a buon fine, anche se il cliente chiude il browser.
 * Gli ordini si gestiscono poi da /dashboard, che legge direttamente Stripe.
 *
 * La firma si verifica sul body RAW: niente body parser di Vercel.
 */
const Stripe = require('stripe');
const { META, fetchItems, buildOrder } = require('./_lib/orders.js');
const sendcloud = require('./_lib/sendcloud.js');
const fornitore = require('./_lib/fornitore.js');
const { sendMail, customerConfirmation, ownerNotification, OWNER_TO } = require('./_lib/email.js');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const ENDPOINT_SECRET = process.env.STRIPE_WEBHOOK_SECRET;

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const handler = async (req, res) => {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }
  if (!ENDPOINT_SECRET) {
    console.error('[webhook] STRIPE_WEBHOOK_SECRET non configurata');
    return res.status(500).json({ error: 'Webhook secret not configured' });
  }

  let event;
  try {
    const rawBody = await readRawBody(req);
    const sig = req.headers['stripe-signature'];
    event = stripe.webhooks.constructEvent(rawBody, sig, ENDPOINT_SECRET);
  } catch (err) {
    console.error('[webhook] Verifica firma fallita:', err.message);
    return res.status(400).json({ error: 'Firma non valida' });
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object;
    // Con metodi asincroni "completed" può arrivare prima dell'incasso: niente conferme finché non è pagato.
    if (session.payment_status && session.payment_status !== 'paid') {
      console.log('[webhook] Sessione completata ma non pagata:', session.id, session.payment_status);
      return res.status(200).json({ received: true });
    }
    try {
      // L'evento non porta il nome della tariffa (Standard/Express): si rilegge la sessione.
      const full = await stripe.checkout.sessions
        .retrieve(session.id, { expand: ['shipping_cost.shipping_rate'] })
        .catch(() => session);
      const items = await fetchItems(stripe, session.id);
      const order = buildOrder(full, items);

      /* Record durevole nei log Vercel */
      console.log('[ORDER] ' + JSON.stringify({
        id: order.id,
        total: (order.total / 100).toFixed(2),
        currency: order.currency,
        customerEmail: order.customerEmail,
        customerName: order.customerName,
        items: order.items.map((i) => ({ name: i.name, size: i.size, qty: i.qty, amount: (i.amountTotal / 100).toFixed(2) })),
        shipping: { name: order.shipName, address: order.address },
      }));

      if (await sendMail(ownerNotification(order))) {
        console.log('[webhook] Notifica negozio inviata a', OWNER_TO);
      }
      if (order.customerEmail && await sendMail(customerConfirmation(order))) {
        console.log('[webhook] Conferma cliente inviata a', order.customerEmail);
      }

      if (sendcloud.isConfigured() && process.env.SENDCLOUD_AUTO !== '0' && order.paymentIntentId) {
        try {
          const scId = await sendcloud.pushOrder(order);
          await stripe.paymentIntents.update(order.paymentIntentId, {
            metadata: { [META.scOrder]: scId, [META.scSentAt]: new Date().toISOString(), [META.scError]: '' },
          });
          console.log('[webhook] Ordine mandato a Sendcloud', scId);
        } catch (err) {
          // Si rimanda a mano dalla dashboard, dove si vede l'errore.
          console.error('[webhook] Sendcloud non riuscito:', err.message);
          await stripe.paymentIntents.update(order.paymentIntentId, {
            metadata: { [META.scError]: String(err.message).slice(0, 450) },
          }).catch(() => {});
        }
      }

      // Al fornitore una volta sola: Stripe a volte ripete lo stesso evento.
      if (fornitore.isSupplierOn() && order.paymentIntentId) {
        try {
          const pi = await stripe.paymentIntents.retrieve(order.paymentIntentId);
          if (!(pi.metadata || {})[META.supplierEmail]) {
            const r = await fornitore.inviaFornitore(order);
            if (r.inviate > 0) {
              await stripe.paymentIntents.update(order.paymentIntentId, { metadata: { [META.supplierEmail]: new Date().toISOString() } });
            }
            console.log(`[webhook] Fornitore: ${r.inviate}/${r.totale} email a ${fornitore.supplierTo()}`);
          }
        } catch (err) {
          console.error('[webhook] Email al fornitore non riuscita:', err.message);
        }
      }
    } catch (err) {
      /* Logghiamo ma rispondiamo 200: l'evento è valido, evitiamo retry infiniti per un errore interno. */
      console.error('[webhook] Errore elaborazione ordine:', err.message);
    }
  }

  res.status(200).json({ received: true });
};

handler.config = { api: { bodyParser: false } };

module.exports = handler;
module.exports.config = { api: { bodyParser: false } };
