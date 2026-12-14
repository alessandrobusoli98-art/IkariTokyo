/*
 * Gli ordini di IkariTokyo vivono in Stripe: nessun database.
 *
 * - L'ordine è la Checkout Session pagata (cliente, indirizzo, totale).
 * - Le righe arrivano da listLineItems; la taglia sta nella descrizione del
 *   prodotto Stripe ("Taglia: M"), per questo si espande price.product.
 * - Lo stato di lavorazione (spedito, corriere, numero, nota) si scrive nei
 *   metadati del PaymentIntent, che Stripe lascia modificare dopo il pagamento.
 */

/* Corrieri: il link di tracciamento si compone da solo solo dove il formato è certo. */
const CARRIERS = {
  poste: { name: 'Poste Italiane', url: (c) => `https://www.poste.it/cerca/index.html#/risultati-spedizioni/${encodeURIComponent(c)}` },
  brt:   { name: 'BRT', url: null },
  gls:   { name: 'GLS', url: null },
  sda:   { name: 'SDA', url: null },
  dhl:   { name: 'DHL', url: (c) => `https://www.dhl.com/it-it/home/tracciamento.html?tracking-id=${encodeURIComponent(c)}` },
  ups:   { name: 'UPS', url: (c) => `https://www.ups.com/track?loc=it_IT&tracknum=${encodeURIComponent(c)}` },
  inpost: { name: 'InPost', url: null },
  fedex: { name: 'FedEx', url: null },
  altro: { name: 'Corriere', url: null },
};

/** Chiavi dei metadati sul PaymentIntent (max 40 caratteri, valori max 500). */
const META = {
  status: 'ikari_status',          // 'spedito' | assente
  carrier: 'ikari_carrier',
  tracking: 'ikari_tracking',
  trackingUrl: 'ikari_tracking_url',
  shippedAt: 'ikari_shipped_at',
  shippedEmail: 'ikari_shipped_email', // ISO della mail di spedizione inviata
  shippedBy: 'ikari_shipped_by',       // email dell'account che l'ha segnato spedito
  delayEmail: 'ikari_delay_email',     // ISO della mail di scuse per il ritardo
  delayCode: 'ikari_delay_code',       // codice sconto dato con quella mail
  refundEmail: 'ikari_refund_email',   // ISO della mail di rimborso
  note: 'ikari_note',
  carrierName: 'ikari_carrier_name',
  supplierEmail: 'ikari_supplier_email', // ISO dell'email al fornitore (Unique Wear)   // nome del corriere quando non è fra quelli noti
  deliveredAt: 'ikari_delivered_at',
  // Sendcloud (vedi _lib/sendcloud.js)
  scOrder: 'ikari_sc_order',           // id dell'ordine in Sendcloud
  scSentAt: 'ikari_sc_sent_at',        // ISO dell'invio a Sendcloud
  scError: 'ikari_sc_error',           // ultimo errore d'invio (vuoto se riuscito)
  scParcel: 'ikari_sc_parcel',         // id del pacco
  scStatusId: 'ikari_sc_status_id',
  scStatus: 'ikari_sc_status',         // stato in italiano
  scStatusAt: 'ikari_sc_status_at',    // ISO del cambio di stato
  scStatusTs: 'ikari_sc_status_ts',    // ms dal corriere, per scartare gli aggiornamenti in ritardo
};

/* Espansioni della Checkout Session che servono a buildOrder. */
const SESSION_EXPAND = ['payment_intent', 'payment_intent.latest_charge', 'shipping_cost.shipping_rate'];

function sizeOf(product) {
  if (!product || typeof product !== 'object') return '';
  if (product.metadata && product.metadata.size) return String(product.metadata.size);
  const m = /Taglia:\s*([A-Z0-9]+)/i.exec(product.description || '');
  return m ? m[1].toUpperCase() : '';
}

/* T-Shirt o Felpa: dall'id del catalogo (ts-/hd-), altrimenti dal nome che la cassa compone ("… — Felpa"). */
function categoryOf(productId, name) {
  if (/^hd-/.test(productId)) return 'felpa';
  if (/^ts-/.test(productId)) return 'tshirt';
  return /—\s*felpa\s*$/i.test(name || '') ? 'felpa' : 'tshirt';
}

function mapLineItem(li) {
  const product = li.price && typeof li.price.product === 'object' ? li.price.product : null;
  const image = product && Array.isArray(product.images) && product.images[0] ? product.images[0] : '';
  const productId = product && product.metadata && product.metadata.product_id ? String(product.metadata.product_id) : '';
  const name = li.description || (product && product.name) || 'Articolo';
  return {
    name,
    productId,
    cat: categoryOf(productId, name),
    size: sizeOf(product),
    qty: li.quantity || 1,
    unitAmount: li.price ? li.price.unit_amount : null,
    amountTotal: li.amount_total,
    image,
  };
}

/** Righe d'ordine con la taglia: una chiamata per sessione, il risultato non cambia mai. */
const lineCache = new Map();
async function fetchItems(stripe, sessionId) {
  if (lineCache.has(sessionId)) return lineCache.get(sessionId);
  const res = await stripe.checkout.sessions.listLineItems(sessionId, {
    limit: 100,
    expand: ['data.price.product'],
  });
  const items = res.data.map(mapLineItem);
  lineCache.set(sessionId, items);
  if (lineCache.size > 2000) lineCache.delete(lineCache.keys().next().value);
  return items;
}

function shipmentFrom(meta) {
  const m = meta || {};
  const key = m[META.carrier] || '';
  const carrier = CARRIERS[key];
  return {
    status: m[META.status] === 'spedito' ? 'spedito' : 'da-spedire',
    carrier: key,
    carrierName: (key === 'altro' && m[META.carrierName]) || (carrier ? carrier.name : ''),
    tracking: m[META.tracking] || '',
    trackingUrl: m[META.trackingUrl] || '',
    shippedAt: m[META.shippedAt] || '',
    emailSentAt: m[META.shippedEmail] || '',
    shippedBy: m[META.shippedBy] || '',
    delayEmailAt: m[META.delayEmail] || '',
    delayCode: m[META.delayCode] || '',
    refundEmailAt: m[META.refundEmail] || '',
    note: m[META.note] || '',
    deliveredAt: m[META.deliveredAt] || '',
    supplierEmailAt: m[META.supplierEmail] || '',
    sendcloud: {
      orderId: m[META.scOrder] || '',
      sentAt: m[META.scSentAt] || '',
      error: m[META.scError] || '',
      parcelId: m[META.scParcel] || '',
      statusId: Number(m[META.scStatusId] || 0) || 0,
      status: m[META.scStatus] || '',
      statusAt: m[META.scStatusAt] || '',
    },
  };
}

/**
 * Sessione Stripe (con payment_intent, eventualmente latest_charge e
 * shipping_cost.shipping_rate espansi) + righe → ordine per dashboard ed email.
 */
function buildOrder(session, items) {
  const details = session.customer_details || {};
  const shipping = session.shipping_details
    || (session.collected_information && session.collected_information.shipping_details)
    || null;
  const pi = session.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = pi && pi.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const rate = session.shipping_cost && typeof session.shipping_cost.shipping_rate === 'object'
    ? session.shipping_cost.shipping_rate : null;

  const refunded = charge ? charge.amount_refunded || 0 : 0;
  const shipment = shipmentFrom(pi && pi.metadata);
  let status = shipment.status;
  if (charge && refunded >= (session.amount_total || 0) && refunded > 0) status = 'rimborsato';

  return {
    id: session.id,
    paymentIntentId: pi ? pi.id : (typeof session.payment_intent === 'string' ? session.payment_intent : ''),
    created: session.created,
    livemode: Boolean(session.livemode),
    currency: (session.currency || 'eur').toUpperCase(),
    total: session.amount_total || 0,
    subtotal: session.amount_subtotal || 0,
    shippingCost: session.shipping_cost ? session.shipping_cost.amount_total || 0 : 0,
    shippingLabel: rate ? rate.display_name : '',
    discount: (session.total_details && session.total_details.amount_discount) || 0,
    refunded,
    customerName: details.name || (shipping && shipping.name) || '',
    customerEmail: details.email || session.customer_email || '',
    phone: details.phone || '',
    shipName: (shipping && shipping.name) || details.name || '',
    address: (shipping && shipping.address) || null,
    items: items || [],
    status,
    shipment,
  };
}

module.exports = { CARRIERS, META, SESSION_EXPAND, fetchItems, buildOrder, mapLineItem, categoryOf };
