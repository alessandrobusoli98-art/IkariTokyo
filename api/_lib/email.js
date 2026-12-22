/*
 * Email del negozio: conferma d'ordine al cliente, avviso al negozio e
 * avviso di spedizione, tutte da info@ikaritokyo.it.
 *
 * Canale principale: Resend (RESEND_API_KEY, chiave «solo invio»). Se Resend
 * manca o rifiuta il messaggio (per esempio dominio non ancora verificato),
 * la stessa mail riparte via SMTP dalla casella IONOS (SMTP_PASS).
 *
 * Regola di fondo: una mail che non parte non deve mai far fallire un ordine
 * o un'operazione della dashboard. Ogni errore finisce nei log e basta.
 *
 * Senza nessuno dei due canali il sito funziona uguale, solo muto.
 *
 * I file in api/ che iniziano con "_" non diventano funzioni su Vercel.
 */
const SMTP_HOST = process.env.SMTP_HOST || 'smtp.ionos.it';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '465', 10);
const SMTP_USER = process.env.SMTP_USER || 'info@ikaritokyo.it';
const MAIL_FROM = process.env.ORDER_EMAIL_FROM || 'IkariTokyo <info@ikaritokyo.it>';
const OWNER_TO = process.env.ORDER_EMAIL_TO || 'info@ikaritokyo.it';

const BRAND = {
  red: '#c41230',
  dark: '#0c0c0c',
  mid: '#666666',
  line: '#ececec',
  bg: '#f4f4f2',
  logo: 'https://www.ikaritokyo.it/assets/logo.png',
  site: 'https://www.ikaritokyo.it',
  serif: "'PT Serif', Georgia, 'Times New Roman', serif",
  sans: "'Helvetica Neue', Helvetica, Arial, sans-serif",
};

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const euro = (cents) => (Number(cents || 0) / 100).toFixed(2);

/** Numero d'ordine leggibile, lo stesso in dashboard e nelle email. */
function orderNumber(sessionId) {
  return String(sessionId || '').replace(/^cs_(live|test)_/, '').slice(-8).toUpperCase();
}

/** "Luffy — Nika — T-Shirt · Taglia M": la taglia sta nella descrizione del prodotto Stripe. */
function itemLabel(item) {
  return item.size ? `${item.name} · Taglia ${item.size}` : item.name;
}

const resendKey = () => String(process.env.RESEND_API_KEY || '').trim();

function isMailConfigured() {
  return Boolean(resendKey() || process.env.SMTP_PASS);
}

let transporter = null;
function getTransporter() {
  if (!process.env.SMTP_PASS) return null;
  if (transporter) return transporter;
  let nodemailer;
  try {
    nodemailer = require('nodemailer');
  } catch (e) {
    console.error('[email] nodemailer non disponibile:', e.message);
    return null;
  }
  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port: SMTP_PORT,
    secure: SMTP_PORT === 465, // 465 = SSL, 587 = STARTTLS
    auth: { user: SMTP_USER, pass: process.env.SMTP_PASS },
  });
  return transporter;
}

/* Invio con l'API di Resend. Torna true se Resend ha accettato il messaggio. */
/*
 * Allegati: [{ filename, content: Buffer, contentType, cid? }]. Con `cid` l'immagine
 * sta dentro l'email (<img src="cid:…">) invece che fra gli allegati.
 */
async function sendViaResend({ to, subject, html, text, attachments }) {
  const key = resendKey();
  if (!key) return false;
  const files = (attachments || []).map((a) => ({
    filename: a.filename, content: a.content.toString('base64'),
    ...(a.contentType ? { content_type: a.contentType } : {}), ...(a.cid ? { content_id: a.cid } : {}),
  }));
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: MAIL_FROM, to: [to], reply_to: OWNER_TO, subject, html, text, ...(files.length ? { attachments: files } : {}) }),
      // Con le grafiche allegate il messaggio pesa decine di MB: più tempo per caricarlo.
      signal: AbortSignal.timeout(files.length ? 90000 : 10000),
    });
    if (res.ok) return true;
    const body = await res.json().catch(() => ({}));
    console.error('[email] Resend ha rifiutato:', subject, res.status, body.message || '');
  } catch (err) {
    console.error('[email] Resend non raggiungibile:', subject, err.message);
  }
  return false;
}

async function sendViaSmtp({ to, subject, html, text, attachments }) {
  const t = getTransporter();
  if (!t) return false;
  const files = (attachments || []).map((a) => ({
    filename: a.filename, content: a.content, ...(a.contentType ? { contentType: a.contentType } : {}), ...(a.cid ? { cid: a.cid } : {}),
  }));
  try {
    await t.sendMail({ from: MAIL_FROM, to, replyTo: OWNER_TO, subject, html, text, ...(files.length ? { attachments: files } : {}) });
    return true;
  } catch (err) {
    console.error('[email] SMTP, invio fallito:', subject, err.message);
    return false;
  }
}

/** Torna true solo se Resend o il server IONOS ha preso in carico il messaggio. */
async function sendMail(msg) {
  if (!isMailConfigured()) {
    console.log('[email] Nessun canale configurato (RESEND_API_KEY / SMTP_PASS), nessuna email:', msg.subject);
    return false;
  }
  if (!msg.to || !String(msg.to).includes('@')) return false;
  if (await sendViaResend(msg)) return true;
  if (!process.env.SMTP_PASS) return false;
  if (resendKey()) console.log('[email] Ripiego su SMTP IONOS:', msg.subject);
  return sendViaSmtp(msg);
}

/* Wrapper comune (logo + card bianca + footer), robusto sui client di posta. */
function emailShell(innerHtml, preheader) {
  return `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting"><title>IkariTokyo</title></head>
<body style="margin:0;padding:0;background:${BRAND.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${BRAND.bg};font-size:1px;line-height:1px">${esc(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${BRAND.bg};padding:24px 12px">
  <tr><td align="center">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;background:#ffffff;border:1px solid ${BRAND.line}">
      <tr><td style="background:#ffffff;padding:30px 0 24px;text-align:center">
        <img src="${BRAND.logo}" alt="IkariTokyo" height="48" style="height:48px;display:inline-block;border:0">
      </td></tr>
      <tr><td style="height:4px;background:${BRAND.red};font-size:0;line-height:0">&nbsp;</td></tr>
      <tr><td style="padding:36px 40px 40px 40px;font-family:${BRAND.sans};color:${BRAND.dark}">
        ${innerHtml}
      </td></tr>
    </table>
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%">
      <tr><td style="padding:22px 40px;text-align:center;font-family:${BRAND.sans};color:${BRAND.mid};font-size:12px;line-height:1.6">
        <strong style="color:${BRAND.dark}">IkariTokyo</strong> — Abbigliamento Anime Streetwear<br>
        <a href="${BRAND.site}" style="color:${BRAND.mid};text-decoration:underline">ikaritokyo.it</a> ·
        <a href="mailto:info@ikaritokyo.it" style="color:${BRAND.mid};text-decoration:underline">info@ikaritokyo.it</a>
      </td></tr>
    </table>
  </td></tr>
</table>
</body></html>`;
}

function itemsTable(order) {
  const rows = order.items.map((i) => `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px">${esc(itemLabel(i))}<span style="color:${BRAND.mid}">  ×${i.qty}</span></td>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px;text-align:right;white-space:nowrap">€${euro(i.amountTotal)}</td>
    </tr>`).join('');
  const ship = order.shippingCost > 0 ? `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px;color:${BRAND.mid}">${esc(order.shippingLabel || 'Spedizione')}</td>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px;text-align:right;white-space:nowrap;color:${BRAND.mid}">€${euro(order.shippingCost)}</td>
    </tr>` : '';
  const discount = order.discount > 0 ? `
    <tr>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px;color:${BRAND.mid}">Sconto</td>
      <td style="padding:12px 0;border-bottom:1px solid ${BRAND.line};font-size:15px;text-align:right;white-space:nowrap;color:${BRAND.mid}">−€${euro(order.discount)}</td>
    </tr>` : '';
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${BRAND.line}">
    ${rows}${ship}${discount}
    <tr>
      <td style="padding:16px 0 0;font-size:17px;font-weight:bold">Totale</td>
      <td style="padding:16px 0 0;font-size:17px;font-weight:bold;text-align:right;color:${BRAND.red}">€${euro(order.total)} ${esc(order.currency)}</td>
    </tr>
  </table>`;
}

function addressLines(order) {
  const a = order.address;
  if (!a) return [];
  return [
    order.shipName || order.customerName || '',
    `${a.line1 || ''}${a.line2 ? ' ' + a.line2 : ''}`,
    `${a.postal_code || ''} ${a.city || ''}`,
    `${a.state || ''} ${a.country || ''}`,
  ].filter((l) => l && l.trim());
}

const label = (t) => `<p style="font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:${BRAND.mid};margin:30px 0 8px">${t}</p>`;
const firstName = (order) => {
  const n = (order.shipName || order.customerName || '').trim().split(/\s+/)[0];
  return n ? `Ciao ${esc(n)},` : 'Ciao,';
};

function itemsText(order) {
  const lines = order.items.map((i) => `  - ${i.qty}x ${itemLabel(i)}  EUR ${euro(i.amountTotal)}`);
  if (order.shippingCost > 0) lines.push(`  - ${order.shippingLabel || 'Spedizione'}  EUR ${euro(order.shippingCost)}`);
  if (order.discount > 0) lines.push(`  - Sconto  -EUR ${euro(order.discount)}`);
  return lines.join('\n');
}

/* ── Conferma d'ordine al cliente ─────────────────────────────── */
function customerConfirmation(order) {
  const ship = addressLines(order).map(esc).join('<br>');
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 6px;font-weight:normal">Grazie per il tuo ordine</h1>
    <p style="color:${BRAND.mid};font-size:15px;line-height:1.6;margin:0 0 28px">${firstName(order)} abbiamo ricevuto il tuo pagamento e stiamo preparando il tuo pacco. Ecco il riepilogo:</p>
    ${itemsTable(order)}
    ${ship ? `${label('Spedizione a')}<p style="font-size:15px;line-height:1.6;margin:0">${ship}</p>` : ''}
    <div style="margin:34px 0 30px"><a href="${BRAND.site}" style="display:inline-block;background:${BRAND.dark};color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:.04em;text-transform:uppercase;padding:14px 28px">Continua lo shopping</a></div>
    <p style="color:${BRAND.mid};font-size:14px;line-height:1.7;margin:0;border-top:1px solid ${BRAND.line};padding-top:22px">
      Ti scriveremo di nuovo quando il pacco partirà, con il numero per seguirlo. Per qualsiasi domanda rispondi pure a questa email o scrivici a <a href="mailto:info@ikaritokyo.it" style="color:${BRAND.red}">info@ikaritokyo.it</a>.<br><br>
      <span style="color:#aaa;font-size:12px">Ordine ${esc(orderNumber(order.id))}</span>
    </p>`;
  return {
    to: order.customerEmail,
    subject: `Conferma del tuo ordine IkariTokyo #${orderNumber(order.id)}`,
    html: emailShell(inner, `Grazie per il tuo ordine IkariTokyo — €${euro(order.total)}`),
    text: `Grazie per il tuo ordine IkariTokyo!\n\nAbbiamo ricevuto il tuo pagamento. Riepilogo:\n${itemsText(order)}\n\nTotale: EUR ${euro(order.total)}\nSpedizione a: ${addressLines(order).join(', ') || '-'}\n\nTi scriveremo di nuovo quando il pacco partirà.\nDomande? Scrivici a info@ikaritokyo.it\n\nOrdine ${orderNumber(order.id)}\nikaritokyo.it`,
  };
}

/* ── Avviso al negozio ────────────────────────────────────────── */
function ownerNotification(order) {
  const ship = addressLines(order).map(esc).join('<br>');
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:24px;margin:0 0 6px;font-weight:normal">Nuovo ordine #${esc(orderNumber(order.id))}</h1>
    <p style="font-size:28px;font-weight:bold;color:${BRAND.red};margin:0 0 24px">€${euro(order.total)} ${esc(order.currency)}</p>
    <p style="font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:${BRAND.mid};margin:0 0 6px">Cliente</p>
    <p style="font-size:15px;line-height:1.6;margin:0 0 22px">${esc(order.customerName) || '—'}<br><a href="mailto:${esc(order.customerEmail)}" style="color:${BRAND.red}">${esc(order.customerEmail) || 'no email'}</a>${order.phone ? '<br>' + esc(order.phone) : ''}</p>
    ${itemsTable(order)}
    ${label('Spedire a')}
    <p style="font-size:15px;line-height:1.6;margin:0 0 24px">${ship || 'Non fornito'}</p>
    <div style="margin:0 0 26px"><a href="${BRAND.site}/dashboard" style="display:inline-block;background:${BRAND.dark};color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:.04em;text-transform:uppercase;padding:14px 28px">Apri la dashboard</a></div>
    <p style="color:#aaa;font-size:12px;margin:0;border-top:1px solid ${BRAND.line};padding-top:18px">Stripe session: ${esc(order.id)}</p>`;
  return {
    to: OWNER_TO,
    subject: `🛒 Nuovo ordine #${orderNumber(order.id)} — €${euro(order.total)}`,
    html: emailShell(inner, `Nuovo ordine €${euro(order.total)} — ${order.customerEmail || ''}`),
    text: `Nuovo ordine IkariTokyo #${orderNumber(order.id)}\n\nTotale: EUR ${euro(order.total)}\nCliente: ${order.customerName || '-'} <${order.customerEmail || 'no email'}>${order.phone ? ' ' + order.phone : ''}\n\nArticoli:\n${itemsText(order)}\n\nSpedire a: ${addressLines(order).join(', ') || 'Non fornito'}\n\nDashboard: ${BRAND.site}/dashboard\nStripe session: ${order.id}`,
  };
}

/* ── Avviso di spedizione al cliente ──────────────────────────── */
function shippedNotification(order) {
  const s = order.shipment || {};
  const ship = addressLines(order).map(esc).join('<br>');
  const tracking = s.tracking
    ? `${label('Numero di spedizione')}
       <p style="font-size:18px;font-family:Menlo,Consolas,monospace;margin:0 0 6px">${esc(s.tracking)}</p>
       <p style="font-size:14px;color:${BRAND.mid};margin:0">Corriere: ${esc(s.carrierName || 'corriere')}</p>
       ${s.trackingUrl ? `<div style="margin:24px 0 6px"><a href="${esc(s.trackingUrl)}" style="display:inline-block;background:${BRAND.red};color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:.04em;text-transform:uppercase;padding:14px 28px">Segui il pacco</a></div>` : ''}`
    : (s.carrierName ? `${label('Corriere')}<p style="font-size:15px;margin:0">${esc(s.carrierName)}</p>` : '');
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 6px;font-weight:normal">Il tuo ordine è partito</h1>
    <p style="color:${BRAND.mid};font-size:15px;line-height:1.6;margin:0 0 8px">${firstName(order)} abbiamo affidato il tuo pacco al corriere: a breve sarà da te.</p>
    ${tracking}
    ${label('Nel pacco')}
    ${itemsTable(order)}
    ${ship ? `${label('Spedito a')}<p style="font-size:15px;line-height:1.6;margin:0">${ship}</p>` : ''}
    <p style="color:${BRAND.mid};font-size:14px;line-height:1.7;margin:32px 0 0;border-top:1px solid ${BRAND.line};padding-top:22px">
      Il tracciamento può impiegare qualche ora a comparire sul sito del corriere. Per qualsiasi domanda rispondi a questa email o scrivici a <a href="mailto:info@ikaritokyo.it" style="color:${BRAND.red}">info@ikaritokyo.it</a>.<br><br>
      <span style="color:#aaa;font-size:12px">Ordine ${esc(orderNumber(order.id))}</span>
    </p>`;
  const trackText = s.tracking
    ? `Numero di spedizione: ${s.tracking} (${s.carrierName || 'corriere'})${s.trackingUrl ? '\nSegui il pacco: ' + s.trackingUrl : ''}\n\n`
    : (s.carrierName ? `Corriere: ${s.carrierName}\n\n` : '');
  return {
    to: order.customerEmail,
    subject: `Il tuo ordine IkariTokyo #${orderNumber(order.id)} è stato spedito`,
    html: emailShell(inner, s.tracking ? `Spedito con ${s.carrierName || 'corriere'}: ${s.tracking}` : 'Il tuo pacco è partito'),
    text: `Il tuo ordine IkariTokyo è partito!\n\n${trackText}Nel pacco:\n${itemsText(order)}\n\nSpedito a: ${addressLines(order).join(', ') || '-'}\n\nDomande? Scrivici a info@ikaritokyo.it\n\nOrdine ${orderNumber(order.id)}\nikaritokyo.it`,
  };
}

const button = (href, text, bg) => `<a href="${esc(href)}" style="display:inline-block;background:${bg || BRAND.dark};color:#ffffff;text-decoration:none;font-size:14px;letter-spacing:.04em;text-transform:uppercase;padding:14px 28px">${text}</a>`;
const footerNote = (order, extra) => `
    <p style="color:${BRAND.mid};font-size:14px;line-height:1.7;margin:32px 0 0;border-top:1px solid ${BRAND.line};padding-top:22px">
      ${extra ? extra + ' ' : ''}Per qualsiasi domanda rispondi a questa email o scrivici a <a href="mailto:info@ikaritokyo.it" style="color:${BRAND.red}">info@ikaritokyo.it</a>.<br><br>
      <span style="color:#aaa;font-size:12px">Ordine ${esc(orderNumber(order.id))}</span>
    </p>`;

/* ── Ritardo: scuse al cliente, con eventuale codice sconto ───── */
function delayNotification(order, code, percent) {
  const pct = percent || 15;
  const codeBlock = code ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:30px 0 6px;background:${BRAND.bg};border:1px dashed ${BRAND.red}">
      <tr><td style="padding:24px 20px;text-align:center">
        <p style="font-size:13px;letter-spacing:.05em;text-transform:uppercase;color:${BRAND.mid};margin:0 0 10px">Il tuo codice sconto del ${pct}%</p>
        <p style="font-size:26px;font-family:Menlo,Consolas,monospace;font-weight:bold;letter-spacing:.08em;color:${BRAND.red};margin:0 0 10px">${esc(code)}</p>
        <p style="font-size:13px;line-height:1.6;color:${BRAND.mid};margin:0">Inseriscilo al momento del pagamento sul nostro sito.<br>Vale per il tuo prossimo ordine.</p>
      </td></tr>
    </table>
    <div style="margin:24px 0 6px">${button(BRAND.site, 'Vai al negozio')}</div>` : '';
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 6px;font-weight:normal">Un aggiornamento sul tuo ordine</h1>
    <p style="color:${BRAND.dark};font-size:15px;line-height:1.7;margin:0 0 14px">${firstName(order)} ti scriviamo per scusarci: in questi giorni abbiamo ricevuto un numero di ordini molto più alto del solito e stiamo impiegando più tempo del previsto per prepararli.</p>
    <p style="color:${BRAND.dark};font-size:15px;line-height:1.7;margin:0 0 14px">Non preoccuparti: <strong>abbiamo già iniziato a lavorare al tuo ordine</strong> e a breve riceverai un'email con il numero di spedizione per seguire il pacco.</p>
    ${code ? `<p style="color:${BRAND.dark};font-size:15px;line-height:1.7;margin:0">Per farci perdonare l'attesa, ti regaliamo uno sconto del ${pct}% sul tuo prossimo acquisto.</p>` : ''}
    ${codeBlock}
    ${label('Il tuo ordine')}
    ${itemsTable(order)}
    ${footerNote(order, 'Grazie per la pazienza e per aver scelto IkariTokyo.')}`;
  return {
    to: order.customerEmail,
    subject: `Un aggiornamento sul tuo ordine IkariTokyo #${orderNumber(order.id)}`,
    html: emailShell(inner, code ? `Abbiamo iniziato a preparare il tuo ordine. Per scusarci, un codice sconto del ${pct}%.` : 'Abbiamo iniziato a preparare il tuo ordine.'),
    text: `Ciao,\n\nti scriviamo per scusarci: in questi giorni abbiamo ricevuto un numero di ordini molto più alto del solito e stiamo impiegando più tempo del previsto per prepararli.\n\nNon preoccuparti: abbiamo già iniziato a lavorare al tuo ordine e a breve riceverai un'email con il numero di spedizione per seguire il pacco.\n\n${code ? `Per farci perdonare l'attesa, ecco un codice sconto del ${pct}% sul tuo prossimo acquisto: ${code}\nInseriscilo al momento del pagamento su ikaritokyo.it.\n\n` : ''}Il tuo ordine:\n${itemsText(order)}\n\nGrazie per la pazienza e per aver scelto IkariTokyo.\nDomande? Scrivici a info@ikaritokyo.it\n\nOrdine ${orderNumber(order.id)}\nikaritokyo.it`,
  };
}

/* ── Rimborso al cliente ──────────────────────────────────────── */
function refundNotification(order) {
  const amount = order.refunded || order.total;
  const partial = amount < order.total;
  const what = partial
    ? `un rimborso parziale di <strong>€${euro(amount)}</strong> (su €${euro(order.total)})`
    : `il rimborso completo di <strong>€${euro(amount)}</strong>`;
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 6px;font-weight:normal">Il tuo rimborso è in arrivo</h1>
    <p style="color:${BRAND.dark};font-size:15px;line-height:1.7;margin:0 0 14px">${firstName(order)} abbiamo effettuato ${what} per il tuo ordine #${esc(orderNumber(order.id))}, sullo stesso metodo di pagamento che hai usato per l'acquisto.</p>
    <p style="color:${BRAND.mid};font-size:15px;line-height:1.7;margin:0 0 8px">A seconda della tua banca, l'accredito può richiedere da 5 a 10 giorni lavorativi.</p>
    ${label('Ordine')}
    ${itemsTable(order)}
    <div style="margin:30px 0 6px">${button(BRAND.site, 'Torna al negozio')}</div>
    ${footerNote(order)}`;
  return {
    to: order.customerEmail,
    subject: `Rimborso del tuo ordine IkariTokyo #${orderNumber(order.id)}`,
    html: emailShell(inner, `Rimborso di €${euro(amount)} effettuato`),
    text: `Ciao,\n\nabbiamo effettuato ${partial ? `un rimborso parziale di EUR ${euro(amount)} (su EUR ${euro(order.total)})` : `il rimborso completo di EUR ${euro(amount)}`} per il tuo ordine #${orderNumber(order.id)}, sullo stesso metodo di pagamento usato per l'acquisto.\nA seconda della tua banca, l'accredito può richiedere da 5 a 10 giorni lavorativi.\n\nOrdine:\n${itemsText(order)}\n\nDomande? Scrivici a info@ikaritokyo.it\n\nOrdine ${orderNumber(order.id)}\nikaritokyo.it`,
  };
}

/* ── Ordine d'esempio per le email di prova dalla dashboard ─────── */
function sampleOrder() {
  const img = 'https://res.cloudinary.com/do2eltwlu/image/upload/f_auto,q_90/assets/images/products/';
  return {
    id: 'cs_live_esempio0000000000000000PROVA001',
    currency: 'EUR',
    total: 10590,
    shippingCost: 590,
    shippingLabel: 'Spedizione Standard',
    customerName: 'Mario Rossi',
    customerEmail: 'mario.rossi@example.com',
    phone: '+39 333 1234567',
    shipName: 'Mario Rossi',
    address: { line1: 'Via Esempio 1', line2: '', postal_code: '20121', city: 'Milano', state: 'MI', country: 'IT' },
    items: [
      { name: 'Luffy — Nika — T-Shirt', productId: 'ts-14', cat: 'tshirt', size: 'M', qty: 1, amountTotal: 3500, image: img + 'ts-luffynika-B.png' },
      { name: 'Gojo Satoru — Felpa', productId: 'hd-1', cat: 'felpa', size: 'L', qty: 1, amountTotal: 6500, image: img + 'hd-gojo-B.png' },
    ],
    shipment: { carrier: 'poste', carrierName: 'Poste Italiane', tracking: 'RR123456789IT',
      trackingUrl: 'https://www.poste.it/cerca/index.html#/risultati-spedizioni/RR123456789IT' },
  };
}

/** Tutte le email con l'ordine d'esempio, verso `to`, con [PROVA] nell'oggetto. */
async function sendTestEmails(to) {
  const order = sampleOrder();
  const messages = [
    customerConfirmation(order),
    ownerNotification(order),
    delayNotification(order, 'SCUSA15-ESEMPIO'),
    shippedNotification(order),
    refundNotification({ ...order, refunded: order.total }),
  ];
  let sent = 0;
  for (const m of messages) {
    if (await sendMail({ ...m, to, subject: `[PROVA] ${m.subject}` })) sent++;
  }
  return { sent, total: messages.length };
}

module.exports = {
  // per _lib/fornitore.js
  emailShell, esc, BRAND, addressLines, label, sampleOrder, OWNER_TO,
  sendTestEmails,
  isMailConfigured,
  sendMail,
  orderNumber,
  customerConfirmation,
  ownerNotification,
  shippedNotification,
  delayNotification,
  refundNotification,
  OWNER_TO,
};
