/*
 * Email al fornitore per il dropshipping (Unique Wear, ordini@uniquewear.eu).
 *
 * A ogni ordine pagato il webhook Stripe manda una sola volta un'email con,
 * per ogni capo: SKU, mockup (dentro l'email), colore, taglia, quantità e il
 * file di stampa originale in allegato; più l'indirizzo a cui spedire.
 *
 * Le grafiche stanno in api/_grafiche (non pubbliche, incluse nelle funzioni
 * da vercel.json). Insieme possono superare il limite di un'email: oltre
 * MAX_BYTES vanno in email successive «grafiche (2/3)…».
 *
 * Variabile facoltativa: SUPPLIER_EMAIL (destinatario; «0» spegne l'invio).
 */
const fs = require('fs/promises');
const path = require('path');
const { BY_ID, skuOf, productIdOf } = require('./sku.js');
const { sendMail, orderNumber, emailShell, esc, BRAND, addressLines, label, OWNER_TO } = require('./email.js');

const DIR = path.join(__dirname, '..', '_grafiche');
const MAX_BYTES = 17 * 1024 * 1024; // allegati per email, prima della codifica base64 (+37%): ~23 MB codificati, sotto i 25 MB di Gmail/Google Workspace, che usa Unique Wear

const supplierTo = () => {
  const v = String(process.env.SUPPLIER_EMAIL || 'ordini@uniquewear.eu').trim();
  return v === '0' ? '' : v;
};
const isSupplierOn = () => Boolean(supplierTo());
const inSendcloud = () => Boolean(process.env.SENDCLOUD_PUBLIC_KEY) && process.env.SENDCLOUD_AUTO !== '0';

const TIPO = (cat) => (cat === 'felpa' || cat === 'hoodie' ? 'Felpa' : 'T-Shirt');
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const COLORE = { nero: 'Nero', bianco: 'Bianco', marrone: 'Marrone' };

async function scarica(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) return null;
    return Buffer.from(await res.arrayBuffer());
  } catch {
    return null;
  }
}

/* Righe d'ordine raggruppate per SKU completo (stesso capo e taglia su due righe = una riga). */
function righe(order) {
  const map = new Map();
  for (const i of order.items || []) {
    const id = productIdOf(i);
    const p = BY_ID.get(id) || null;
    const sku = skuOf(id, i.size);
    const r = map.get(sku) || { sku, p, item: i, qty: 0 };
    r.qty += i.qty || 1;
    map.set(sku, r);
  }
  return [...map.values()];
}

/**
 * I messaggi per il fornitore (di solito uno; più d'uno se le grafiche sono troppo pesanti).
 * Le immagini dentro l'email hanno cid «att0», «att1»… e stanno in testa agli allegati:
 * così lo stesso HTML funziona anche con i client che contano le immagini per posizione.
 */
async function messaggiFornitore(order, to) {
  const num = orderNumber(order.id);
  const rs = righe(order);

  // 1. Mockup dentro l'email, uno per prodotto.
  const inline = [];
  const cidDi = new Map();
  for (const r of rs) {
    if (!r.p || cidDi.has(r.p.id)) continue;
    const buf = await scarica(r.p.mockup);
    if (!buf) continue;
    const cid = `att${inline.length}`;
    inline.push({ filename: `${r.p.sku}_mockup.jpg`, content: buf, contentType: 'image/jpeg', cid });
    cidDi.set(r.p.id, cid);
  }

  // 2. Grafiche originali, una per file (due capi con la stessa grafica = un allegato).
  const grafiche = [];
  const allegatoDi = new Map();
  for (const r of rs) {
    if (!r.p || !r.p.grafica || allegatoDi.has(r.p.grafica)) continue;
    try {
      const content = await fs.readFile(path.join(DIR, r.p.grafica));
      const ext = path.extname(r.p.grafica).toLowerCase();
      const filename = `${r.p.sku}_${r.p.grafica}`;
      grafiche.push({ filename, content, contentType: MIME[ext] || 'application/octet-stream' });
      allegatoDi.set(r.p.grafica, filename);
    } catch (err) {
      console.error('[fornitore] grafica non leggibile', r.p.grafica, err.message);
      allegatoDi.set(r.p.grafica, '');
    }
  }

  // 3. Le grafiche nella prima email finché c'è posto, il resto in quelle dopo.
  const pacchi = [[]];
  let usati = inline.reduce((s, a) => s + a.content.length, 0);
  for (const g of grafiche) {
    if (usati + g.content.length > MAX_BYTES && pacchi[pacchi.length - 1].length) { pacchi.push([]); usati = 0; }
    pacchi[pacchi.length - 1].push(g);
    usati += g.content.length;
  }
  const inEmail = new Map(); // file → numero dell'email che lo porta
  pacchi.forEach((pk, n) => pk.forEach((g) => inEmail.set(g.filename, n + 1)));
  const totale = pacchi.length;

  const pezzi = rs.reduce((s, r) => s + r.qty, 0);
  const cella = 'padding:16px 0;border-bottom:1px solid ' + BRAND.line + ';vertical-align:top';
  const capi = rs.map((r) => {
    const p = r.p;
    const nome = p ? `${p.nome} — ${p.tipo}` : r.item.name;
    const colore = p ? COLORE[p.colore] || p.colore : '—';
    const file = p && p.grafica ? allegatoDi.get(p.grafica) : null;
    let grafica;
    if (file) {
      const n = inEmail.get(file);
      grafica = `<span style="color:${BRAND.dark}">📎 ${esc(file)}</span>${totale > 1 ? ` <span style="color:${BRAND.mid}">(email ${n}/${totale})</span>` : ''}`;
    } else if (p && p.grafica) {
      grafica = `<span style="color:${BRAND.red}">File non disponibile: ve lo mandiamo a parte</span>`;
    } else {
      grafica = `<span style="color:${BRAND.red};font-weight:bold">File originale mancante: usate il mockup e scriveteci per il file</span>`;
    }
    const img = p && cidDi.has(p.id)
      ? `<img src="cid:${cidDi.get(p.id)}" width="150" alt="${esc(nome)}" style="width:150px;height:auto;display:block;border:1px solid ${BRAND.line}">`
      : '';
    return `<tr>
      <td style="${cella};width:166px">${img}</td>
      <td style="${cella};font-size:14px;line-height:1.55">
        <div style="font-family:Menlo,Consolas,monospace;font-size:19px;font-weight:bold;letter-spacing:.02em;margin-bottom:4px">${esc(r.sku)}</div>
        <div style="font-size:15px;margin-bottom:6px">${esc(nome)}</div>
        Colore capo: <b>${esc(colore)}</b> · Taglia: <b>${esc(r.item.size || '—')}</b> · Quantità: <b>${r.qty}</b><br>
        Grafica: ${grafica}
        ${p && p.nota ? `<div style="margin-top:6px;color:${BRAND.red}">Nota: ${esc(p.nota)}</div>` : ''}
      </td></tr>`;
  }).join('');

  const indirizzo = addressLines(order).map(esc).join('<br>');
  const express = /express/i.test(order.shippingLabel || '');
  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 6px;font-weight:normal">Nuovo ordine da evadere</h1>
    <p style="color:${BRAND.mid};font-size:15px;line-height:1.6;margin:0">Ordine <b style="color:${BRAND.dark}">#${esc(num)}</b> · ${pezzi} ${pezzi === 1 ? 'capo' : 'capi'} da stampare e spedire al cliente${totale > 1 ? ` · grafiche in ${totale} email` : ''}.</p>
    ${label('Capi')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid ${BRAND.line}">${capi}</table>
    ${label('Spedire a')}
    <p style="font-size:15px;line-height:1.6;margin:0">${indirizzo || '—'}${order.phone ? `<br>Tel. ${esc(order.phone)}` : ''}${order.customerEmail ? `<br>Email: <a href="mailto:${esc(order.customerEmail)}" style="color:${BRAND.dark}">${esc(order.customerEmail)}</a>` : ''}</p>
    ${label('Spedizione')}
    <p style="font-size:15px;line-height:1.6;margin:0">${express ? `<b style="color:${BRAND.red}">EXPRESS</b> <span style="color:${BRAND.mid}">(${esc(order.shippingLabel)})</span>` : esc(order.shippingLabel || 'Standard')}<br>
      ${inSendcloud() ? `<span style="color:${BRAND.mid};font-size:14px">L'ordine è già in Sendcloud tra gli ordini in arrivo, con il numero ${esc(num)}.</span>` : ''}</p>
    <p style="color:${BRAND.mid};font-size:14px;line-height:1.7;margin:32px 0 0;border-top:1px solid ${BRAND.line};padding-top:22px">
      Per qualsiasi problema rispondete a questa email o scrivete a <a href="mailto:${esc(OWNER_TO)}" style="color:${BRAND.red}">${esc(OWNER_TO)}</a>.</p>`;

  const testo = [
    `Nuovo ordine IkariTokyo #${num} da evadere (${pezzi} capi).`, '',
    ...rs.map((r) => {
      const p = r.p;
      const file = p && p.grafica ? allegatoDi.get(p.grafica) : '';
      return `${r.sku} — ${p ? `${p.nome} — ${p.tipo}` : r.item.name}\n  Colore: ${p ? COLORE[p.colore] || p.colore : '—'} · Taglia: ${r.item.size || '—'} · Quantità: ${r.qty}\n  Grafica: ${file || 'MANCANTE, usate il mockup e scriveteci'}${p && p.nota ? `\n  Nota: ${p.nota}` : ''}`;
    }), '',
    `Spedire a: ${addressLines(order).join(', ') || '—'}${order.phone ? ` · Tel. ${order.phone}` : ''}${order.customerEmail ? ` · Email ${order.customerEmail}` : ''}`,
    `Spedizione: ${express ? 'EXPRESS' : 'Standard'}`, '',
    `Per qualsiasi problema: ${OWNER_TO}`,
  ].join('\n');

  const oggetto = `Ordine IkariTokyo #${num} — ${pezzi} ${pezzi === 1 ? 'capo' : 'capi'} da evadere${express ? ' (EXPRESS)' : ''}`;
  const msgs = [{
    to, subject: oggetto,
    html: emailShell(inner, `${rs.map((r) => r.sku).join(', ')}`),
    text: testo,
    attachments: [...inline, ...pacchi[0]],
  }];
  for (let n = 1; n < totale; n++) {
    const elenco = pacchi[n].map((g) => `<li style="margin:4px 0">📎 ${esc(g.filename)}</li>`).join('');
    msgs.push({
      to, subject: `Ordine IkariTokyo #${num} — grafiche (${n + 1}/${totale})`,
      html: emailShell(`<h1 style="font-family:${BRAND.serif};font-size:22px;font-weight:normal;margin:0 0 10px">Grafiche dell'ordine #${esc(num)} (${n + 1}/${totale})</h1>
        <p style="font-size:15px;line-height:1.6;margin:0 0 8px">Continua dall'email con il riepilogo dell'ordine. In allegato:</p><ul style="font-size:15px;padding-left:18px">${elenco}</ul>`, `Grafiche ${n + 1}/${totale}`),
      text: `Grafiche dell'ordine IkariTokyo #${num} (${n + 1}/${totale}):\n${pacchi[n].map((g) => '- ' + g.filename).join('\n')}`,
      attachments: pacchi[n],
    });
  }
  return msgs;
}

/** Manda al fornitore tutte le email dell'ordine. Torna { inviate, totale }. */
async function inviaFornitore(order, to) {
  const dest = to || supplierTo();
  if (!dest) return { inviate: 0, totale: 0 };
  const msgs = await messaggiFornitore(order, dest);
  let inviate = 0;
  for (const m of msgs) if (await sendMail(m)) inviate++;
  return { inviate, totale: msgs.length };
}

/* ── Catalogo completo per il fornitore ─────────────────────────────
 * Un invio una tantum (o a ogni cambio di catalogo): una sola email con il
 * file Excel (api/_grafiche/_catalogo/sku-ikaritokyo.xlsx, generato da
 * _src/catalogo-fornitore.py). Le grafiche non sono allegate: sono nella
 * cartella Google Drive condivisa col fornitore, e ogni riga dell'Excel ha il
 * link al file di quel prodotto. */
const { PRODOTTI } = require('./sku.js');
const DRIVE_CARTELLA = 'https://drive.google.com/drive/folders/1exiYQnCcAOmiQYXkBtC7A_dsY8yxBL79';

/** L'email del catalogo: Excel in allegato, link alla cartella Drive, istruzioni. */
async function messaggiCatalogo(to) {
  const senza = PRODOTTI.filter((p) => !p.grafica);
  const conNota = PRODOTTI.filter((p) => p.nota);
  const sku = PRODOTTI.reduce((s, p) => s + p.taglie.length, 0);
  const nGrafiche = new Set(PRODOTTI.filter((p) => p.grafica).map((p) => p.grafica)).size;
  const p15 = 'style="font-size:15px;line-height:1.6;margin:0"';

  const inner = `
    <h1 style="font-family:${BRAND.serif};font-size:26px;line-height:1.2;margin:0 0 10px;font-weight:normal">Catalogo completo IkariTokyo</h1>
    <p ${p15}>Buongiorno, vi mandiamo il catalogo completo di IkariTokyo da tenere come riferimento per gli ordini che vi arrivano in automatico: <b>${PRODOTTI.length} prodotti</b>, <b>${sku} SKU</b> (uno per taglia) e le <b>${nGrafiche} grafiche</b> per la stampa.</p>
    ${label('File Excel in allegato')}
    <p ${p15}><b>sku-ikaritokyo.xlsx</b>, con quattro fogli: «Leggimi»; «Prodotti», una riga per prodotto con le miniature del mockup e della grafica, il colore del capo, le taglie, il link alla grafica e le note; «SKU», una riga per ogni taglia; «Grafiche», l'anteprima di ogni file con i prodotti che lo usano.</p>
    ${label('Grafiche su Google Drive')}
    <p ${p15}>Le grafiche sono nella cartella Drive <b>IkariTokyo — Grafiche per la stampa</b>, condivisa con questo indirizzo, divise in <b>Maglie</b> e <b>Felpe</b>. Ogni file ha il nome «SKU · Maglia/Felpa · grafica», e nell'Excel la colonna «Grafica su Drive» apre direttamente il file di quel prodotto.</p>
    <p style="margin:16px 0 0"><a href="${DRIVE_CARTELLA}" style="display:inline-block;background:${BRAND.dark};color:#fff;text-decoration:none;padding:12px 20px;font-size:14px;letter-spacing:.04em">Apri la cartella su Drive</a></p>
    ${label('Come leggere uno SKU')}
    <p ${p15}><b>IK-TS14-NE-M</b> = IkariTokyo · <b>TS</b> t-shirt (<b>HD</b> felpa) · <b>14</b> numero del prodotto · <b>NE</b> capo nero (<b>BI</b> bianco, <b>MA</b> marrone) · taglia <b>M</b>.<br>Lo stesso SKU è scritto nelle email degli ordini e in Sendcloud.</p>
    ${label(`Prodotti senza file originale (${senza.length})`)}
    <p style="font-size:15px;line-height:1.6;margin:0 0 8px">Per questi non abbiamo ancora il file di stampa: se arriva un ordine, scriveteci e ve lo mandiamo.</p>
    <p style="font-size:14px;line-height:1.7;margin:0">${senza.map((p) => `${esc(p.sku)} — ${esc(p.nome)} (${esc(p.tipo)})`).join('<br>')}</p>
    ${label('Note')}
    <p style="font-size:14px;line-height:1.7;margin:0">${conNota.map((p) => `<b>${esc(p.sku)}</b> ${esc(p.nome)}: ${esc(p.nota)}`).join('<br>')}</p>
    <p style="color:${BRAND.mid};font-size:14px;line-height:1.7;margin:32px 0 0;border-top:1px solid ${BRAND.line};padding-top:22px">
      Per qualsiasi domanda rispondete a questa email o scrivete a <a href="mailto:${esc(OWNER_TO)}" style="color:${BRAND.red}">${esc(OWNER_TO)}</a>.</p>`;

  const testo = [
    `Catalogo completo IkariTokyo: ${PRODOTTI.length} prodotti, ${sku} SKU, ${nGrafiche} grafiche.`, '',
    'In allegato sku-ikaritokyo.xlsx (Excel, fogli «Leggimi», «Prodotti», «SKU» e «Grafiche»).',
    `Grafiche su Google Drive, cartella «IkariTokyo — Grafiche per la stampa» (Maglie e Felpe): ${DRIVE_CARTELLA}`,
    'Nell\'Excel la colonna «Grafica su Drive» apre il file di ogni prodotto.', '',
    'SKU: IK-TS14-NE-M = IkariTokyo, TS t-shirt (HD felpa), 14 numero prodotto, NE nero (BI bianco, MA marrone), taglia M.', '',
    'Senza file originale (scriveteci se arriva un ordine):', ...senza.map((p) => `- ${p.sku} ${p.nome} (${p.tipo})`), '',
    'Note:', ...conNota.map((p) => `- ${p.sku} ${p.nome}: ${p.nota}`), '',
    `Per qualsiasi domanda: ${OWNER_TO}`,
  ].join('\n');

  return [{
    to, subject: 'IkariTokyo — catalogo completo con SKU e grafiche',
    html: emailShell(inner, `${PRODOTTI.length} prodotti, ${sku} SKU e le grafiche su Drive`), text: testo,
    attachments: [{
      filename: 'sku-ikaritokyo.xlsx',
      content: await fs.readFile(path.join(DIR, '_catalogo', 'sku-ikaritokyo.xlsx')),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }],
  }];
}

module.exports = { messaggiFornitore, inviaFornitore, isSupplierOn, supplierTo, messaggiCatalogo };
