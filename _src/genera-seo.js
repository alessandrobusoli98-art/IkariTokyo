/*
 * Allinea al catalogo (api/products.data.js) tutto ciò che ne dipende:
 *   - llms.txt     conteggi, prezzi, serie, elenco delle collezioni
 *   - sitemap.xml  schede prodotto e pagine /collezioni
 *   - index.html   conteggi nei dati strutturati e link alle collezioni
 * e verifica che le altre due copie del catalogo (script.js, product.js)
 * coincidano con quella del server.
 *
 *   npm run seo         scrive i file
 *   npm run seo:check   non scrive nulla; esce con errore se qualcosa è disallineato
 *
 * I file si possono modificare a mano: lo script tocca solo le righe che
 * riconosce e si ferma se non le trova più.
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { COLLEZIONI, products, prodottiDi, quanti } = require('../api/_lib/collezioni.js');

const RADICE = path.join(__dirname, '..');
const SITE = 'https://www.ikaritokyo.it';
const CONTROLLA = process.argv.includes('--check');
const errori = [];
const leggi = (f) => fs.readFileSync(path.join(RADICE, f), 'utf8');

function sostituisci(testo, re, nuovo, dove) {
  if (!re.test(testo)) {
    errori.push(`${dove}: riga non trovata (${re})`);
    return testo;
  }
  return testo.replace(re, () => nuovo);
}

/* ── Copie del catalogo ─────────────────────────────────── */
function catalogoDi(file) {
  const src = leggi(file);
  const inizio = src.indexOf('const products = [');
  const fine = src.indexOf('\n];', inizio);
  const costanti = src.match(/^const (?:CDN|P)\s*=.*$/gm).join('\n');
  return vm.runInNewContext(`${costanti}\n${src.slice(inizio, fine)}\n];products`);
}
for (const file of ['script.js', 'product.js']) {
  const copia = new Map(catalogoDi(file).map((p) => [p.id, p]));
  for (const p of products) {
    const q = copia.get(p.id);
    if (!q) { errori.push(`${file}: manca ${p.id}`); continue; }
    for (const k of ['name', 'series', 'cat', 'price', 'imgB']) {
      if (q[k] !== p[k]) errori.push(`${file}: ${p.id}.${k} è "${q[k]}", nel catalogo del server è "${p[k]}"`);
    }
    if (String(q.sizes) !== String(p.sizes)) errori.push(`${file}: ${p.id} ha taglie diverse`);
    copia.delete(p.id);
  }
  for (const id of copia.keys()) errori.push(`${file}: ${id} manca in api/products.data.js`);
}

/* ── Collezioni ─────────────────────────────────────────── */
const attive = COLLEZIONI.filter((c) => prodottiDi(c).length);
for (const c of COLLEZIONI) {
  const lista = prodottiDi(c);
  if (lista.length < 3) errori.push(`collezione ${c.slug}: solo ${lista.length} capi, troppo pochi per una pagina`);
  for (const [, id] of c.testo.join(' ').matchAll(/\[\[([^|\]]+)\|/g)) {
    if (!products.some((p) => p.id === id)) errori.push(`collezione ${c.slug}: il testo cita ${id}, che non è in catalogo`);
  }
}

const tshirt = products.filter((p) => p.cat === 'tshirt');
const felpe = products.filter((p) => p.cat === 'hoodie');
const prezzo = (l) => {
  const v = [...new Set(l.map((p) => p.price))].sort((a, b) => a - b);
  return v.length > 1 ? `da ${v[0]} a ${v[v.length - 1]} €` : `${v[0]} €`;
};

/* ── llms.txt ───────────────────────────────────────────── */
function aCapo(voci, larghezza) {
  const righe = [''];
  voci.forEach((v, i) => {
    const pezzo = v + (i < voci.length - 1 ? ' ·' : '');
    const riga = righe[righe.length - 1];
    if (riga && riga.length + 1 + pezzo.length > larghezza) righe.push(pezzo);
    else righe[righe.length - 1] = riga ? `${riga} ${pezzo}` : pezzo;
  });
  return righe.join('\n');
}
function llms() {
  let t = leggi('llms.txt');
  const serie = [...new Set(products.map((p) => p.series))].filter((s) => s !== 'Multi-Anime').sort((a, b) => a.localeCompare(b, 'en'));
  const multi = products.some((p) => p.series === 'Multi-Anime') ? ', oltre a grafiche multi-anime.' : '.';
  t = sostituisci(t, /^> \d+ grafiche originali/m, `> ${products.length} grafiche originali`, 'llms.txt');
  t = sostituisci(t, /^- \*\*Catalogo\*\*:.*$/m, `- **Catalogo**: ${products.length} capi — ${tshirt.length} t-shirt e ${quanti(felpe.length, 'felpa', 'felpe')} con cappuccio`, 'llms.txt');
  t = sostituisci(t, /^- \*\*Prezzi\*\*:.*$/m, `- **Prezzi**: t-shirt ${prezzo(tshirt)}, felpe ${prezzo(felpe)}`, 'llms.txt');
  t = sostituisci(t, /^## Serie rappresentate in catalogo\n[\s\S]*?(?=\n## )/m, `## Serie rappresentate in catalogo\n\n${aCapo([...serie.slice(0, -1), serie[serie.length - 1] + multi], 76)}\n`, 'llms.txt');
  const elenco = attive.map((c) => {
    const l = prodottiDi(c);
    const n = [[l.filter((p) => p.cat === 'tshirt').length, 't-shirt', 't-shirt'], [l.filter((p) => p.cat === 'hoodie').length, 'felpa', 'felpe']];
    return `- [${c.nome}${c.opera ? ` (${c.opera})` : ''}](${SITE}/collezioni/${c.slug}) — ${n.filter(([x]) => x).map((x) => quanti(...x)).join(' e ')}`;
  }).join('\n');
  const blocco = `## Collezioni per serie e personaggio\n\n- [Tutte le collezioni](${SITE}/collezioni)\n${elenco}\n`;
  return /^## Collezioni per serie e personaggio$/m.test(t)
    ? t.replace(/^## Collezioni per serie e personaggio\n[\s\S]*?(?=\n## )/m, () => blocco)
    : sostituisci(t, /^## Pagine principali$/m, `${blocco}\n## Pagine principali`, 'llms.txt');
}

/* ── sitemap.xml ────────────────────────────────────────── */
function sitemap() {
  const righe = leggi('sitemap.xml').split('\n');
  const oggi = new Date().toISOString().slice(0, 10);
  const gestita = (r) => /<loc>[^<]*(\/product\?id=|\/collezioni)/.test(r);
  const vecchie = new Map(righe.filter(gestita).map((r) => [r.match(/<loc>([^<]+)/)[1], r]));
  const riga = (url, priorita) => vecchie.get(url)
    || `  <url><loc>${url}</loc><lastmod>${oggi}</lastmod><changefreq>weekly</changefreq><priority>${priorita}</priority></url>`;
  // Le schede già presenti restano nel loro ordine, le nuove vanno in coda.
  const inCatalogo = new Set(products.map((p) => `${SITE}/product?id=${p.id}`));
  const schede = [...vecchie.keys()].filter((u) => inCatalogo.has(u));
  schede.push(...[...inCatalogo].filter((u) => !vecchie.has(u)));
  const nuove = [
    riga(`${SITE}/collezioni`, '0.9'),
    ...attive.map((c) => riga(`${SITE}/collezioni/${c.slug}`, '0.8')),
    ...schede.map((u) => riga(u, '0.8'))
  ];
  const altre = righe.filter((r) => !gestita(r));
  const dopo = altre.findIndex((r) => r.includes(`${SITE}/about<`));
  if (dopo < 0) errori.push('sitemap.xml: riga di /about non trovata');
  altre.splice(dopo + 1, 0, ...nuove);
  return altre.join('\n');
}

/* ── index.html ─────────────────────────────────────────── */
function home() {
  let t = leggi('index.html');
  t = sostituisci(t, /\d+ grafiche originali su t-shirt/, `${tshirt.length} grafiche originali su t-shirt`, 'index.html');
  t = sostituisci(t, /\d+ grafiche originali su felpe/, `${felpe.length} grafiche originali su felpe`, 'index.html');
  const link = attive.map((c) => `          <li><a href="/collezioni/${c.slug}">${c.nome}</a></li>`).join('\n');
  return sostituisci(t, /<!-- collezioni:inizio[\s\S]*?<!-- collezioni:fine -->/,
    `<!-- collezioni:inizio (generato da npm run seo) -->\n${link}\n          <!-- collezioni:fine -->`, 'index.html');
}

/* ── Template di /product ───────────────────────────────── */
function template() {
  return `// AUTO-GENERATED from _src/product.template.html — do not edit by hand.\n// Regenerate: npm run seo\nmodule.exports = ${JSON.stringify(leggi('_src/product.template.html'))};`;
}

const uscite = { 'llms.txt': llms(), 'sitemap.xml': sitemap(), 'index.html': home(), 'api/product.template.js': template() };
const cambiati = Object.keys(uscite).filter((f) => uscite[f].trimEnd() !== leggi(f).trimEnd());
if (CONTROLLA) cambiati.forEach((f) => errori.push(`${f}: non aggiornato, lancia "npm run seo"`));

if (errori.length) {
  console.error(errori.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
if (!CONTROLLA) cambiati.forEach((f) => fs.writeFileSync(path.join(RADICE, f), uscite[f]));
console.log(`${products.length} capi (${tshirt.length} t-shirt, ${felpe.length} felpe), ${attive.length} collezioni. ${cambiati.length ? `Aggiornati: ${cambiati.join(', ')}` : 'Tutto allineato.'}`);
