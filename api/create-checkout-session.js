const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
const catalog = require('./products.data.js');

/*
 * Prezzi, nomi e immagini si prendono dal catalogo del server, mai dal
 * carrello del browser: prima l'importo arrivava dal localStorage e chiunque
 * poteva pagare una felpa un centesimo cambiando un numero.
 *
 * ts-34 (Zoro — Wanted) è in vendita dalla home (script.js) ma non compare in
 * products.data.js, che alimenta le pagine prodotto: lo si aggiunge qui con
 * gli stessi dati della home, così resta acquistabile.
 */
const P = 'https://res.cloudinary.com/do2eltwlu/image/upload/f_auto,q_90/assets/images/products/';
const EXTRA = [
  { id: 'ts-34', name: 'Zoro — Wanted', series: 'One Piece', cat: 'tshirt', price: 35,
    imgB: P + 'ts-zoroblack-B.png', imgW: null, imgLife: P + 'ts-zoroblack-life.png',
    sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL'] },
];
const BY_ID = new Map([...catalog, ...EXTRA].map((p) => [p.id, p]));

const SITE = 'https://www.ikaritokyo.it';
const MAX_RIGHE = 30;
const MAX_PEZZI_RIGA = 10;
const MAX_PEZZI = 50;

// Spedizione, in centesimi. Le stesse cifre stanno in free-shipping.js (carrello)
// e in spedizione.html: se cambiano qui, vanno cambiate anche lì.
const SPEDIZIONE_STANDARD = 590;
const SPEDIZIONE_EXPRESS = 1290;
const SPEDIZIONE_GRATIS_SOPRA = 6999; // Standard gratuita per subtotali sopra 69,99 €

/* Freno ai tentativi a raffica per indirizzo: vive nella memoria dell'istanza. */
const tentativi = new Map();
function troppiTentativi(ip) {
  const ora = Date.now();
  const finestra = 15 * 60 * 1000;
  const recenti = (tentativi.get(ip) || []).filter((t) => ora - t < finestra);
  recenti.push(ora);
  tentativi.set(ip, recenti);
  if (tentativi.size > 1000) {
    for (const [k, v] of tentativi) if (v.every((t) => ora - t >= finestra)) tentativi.delete(k);
  }
  return recenti.length > 20;
}

/* Gli indirizzi di ritorno da Stripe: solo il dominio del negozio o le anteprime Vercel. */
function originFor(req) {
  const host = String(req.headers.host || '').toLowerCase();
  if (/^(www\.)?ikaritokyo\.it$/.test(host) || /^[a-z0-9-]+\.vercel\.app$/.test(host)) {
    return `https://${host}`;
  }
  return SITE;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'ignoto';
  if (troppiTentativi(ip)) {
    return res.status(429).json({ error: 'Troppi tentativi di pagamento: riprova tra qualche minuto.' });
  }

  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const items = Array.isArray(body.items) ? body.items : [];

    if (items.length === 0) {
      return res.status(400).json({ error: 'Carrello vuoto' });
    }
    if (items.length > MAX_RIGHE) {
      return res.status(400).json({ error: 'Troppi articoli diversi in un solo ordine.' });
    }

    let pezzi = 0;
    const lineItems = [];
    for (const item of items) {
      const product = item && typeof item.id === 'string' ? BY_ID.get(item.id) : null;
      if (!product) {
        return res.status(400).json({ error: 'Un articolo del carrello non è più disponibile: aggiorna il carrello.' });
      }
      const size = typeof item.size === 'string' ? item.size.trim().toUpperCase() : '';
      if (!product.sizes.includes(size)) {
        return res.status(400).json({ error: `Taglia non valida per ${product.name}.` });
      }
      const qty = Math.floor(Number(item.qty));
      if (!Number.isFinite(qty) || qty < 1 || qty > MAX_PEZZI_RIGA) {
        return res.status(400).json({ error: `Quantità non valida per ${product.name}.` });
      }
      pezzi += qty;
      if (pezzi > MAX_PEZZI) {
        return res.status(400).json({ error: 'Troppi pezzi in un solo ordine.' });
      }
      // L'immagine scelta dal cliente (bianca/nera) vale solo se è una di quelle del prodotto.
      const immagini = [product.imgB, product.imgW, product.imgLife].filter(Boolean);
      const img = immagini.includes(item.img) ? item.img : product.imgB;
      const tipo = product.cat === 'hoodie' ? 'Felpa' : 'T-Shirt';

      lineItems.push({
        price_data: {
          currency: 'eur',
          product_data: {
            name: `${product.name} — ${tipo}`,
            description: `Taglia: ${size}`,
            // Letti dalla dashboard e dalle email: la taglia non deve dipendere dal testo.
            metadata: { product_id: product.id, size },
            ...(img ? { images: [img] } : {}),
          },
          unit_amount: Math.round(product.price * 100),
        },
        quantity: qty,
      });
    }

    const email = typeof body.email === 'string' ? body.email.trim() : '';
    const emailValida = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    // Senza spedizione solo con le chiavi di prova: in produzione il cliente
    // non può togliersi le spese, né l'indirizzo, dal browser.
    const testMode = String(process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test_');
    const skipShipping = testMode && body.skipShipping === true;
    const origin = originFor(req);

    // Spedizione Standard gratuita sopra la soglia, calcolata sui prezzi del
    // catalogo (non su quelli del browser). Express resta sempre a pagamento.
    const subtotale = lineItems.reduce((s, li) => s + li.price_data.unit_amount * li.quantity, 0);
    const standardGratis = subtotale > SPEDIZIONE_GRATIS_SOPRA;

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ['card'],
      line_items: lineItems,
      mode: 'payment',
      // Codici sconto Stripe (es. i SCUSA15-… mandati dalla dashboard).
      allow_promotion_codes: true,
      ...(emailValida ? { customer_email: email } : {}),
      success_url: `${origin}/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/checkout.html`,
      ...(skipShipping ? {} : {
        shipping_address_collection: {
          allowed_countries: ['IT', 'FR', 'DE', 'ES', 'GB', 'US', 'JP'],
        },
        shipping_options: [
          {
            shipping_rate_data: {
              type: 'fixed_amount',
              fixed_amount: { amount: standardGratis ? 0 : SPEDIZIONE_STANDARD, currency: 'eur' },
              display_name: standardGratis ? 'Spedizione Standard gratuita' : 'Spedizione Standard',
              delivery_estimate: {
                minimum: { unit: 'business_day', value: 5 },
                maximum: { unit: 'business_day', value: 8 },
              },
            },
          },
          {
            shipping_rate_data: {
              type: 'fixed_amount',
              fixed_amount: { amount: SPEDIZIONE_EXPRESS, currency: 'eur' },
              display_name: 'Spedizione Express',
              delivery_estimate: {
                minimum: { unit: 'business_day', value: 2 },
                maximum: { unit: 'business_day', value: 3 },
              },
            },
          },
        ],
      }),
    });

    res.status(200).json({ url: session.url });
  } catch (err) {
    console.error('Stripe error:', err && err.message);
    // Il dettaglio resta nei log: al browser solo un messaggio generico.
    res.status(500).json({ error: 'Pagamento non disponibile in questo momento. Riprova tra poco.' });
  }
};
