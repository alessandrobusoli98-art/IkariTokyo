/*
 * Pagine collezione, scritte interamente dal server: /collezioni (indice) e
 * /collezioni/<slug>. vercel.json le instrada qui. Testi e criteri di scelta in
 * _lib/collezioni.js, prodotti in products.data.js.
 */
const { COLLEZIONI, products, prodottiDi, trova, quanti } = require('./_lib/collezioni.js');

const SITE = 'https://www.ikaritokyo.it';
const OG_IMAGE = 'https://res.cloudinary.com/do2eltwlu/image/upload/w_1200,h_630,c_fill,f_jpg,q_auto/assets/images/t-shirt-landscape/cyberpunk-view.png';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const json = (o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`;
const foto = (url, w) => url.replace('f_auto,q_90/', `w_${w},c_limit,f_auto,q_90/`);
const tipo = (p) => (p.cat === 'hoodie' ? 'felpa' : 't-shirt');
const scheda = (p) => `/product?id=${p.id}`;

function testo(s) {
  return esc(s).replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, (_, id, parole) =>
    products.some((p) => p.id === id) ? `<a href="/product?id=${id}">${parole}</a>` : parole);
}

/* "T-Shirt e Felpe", al singolare se il capo è uno solo. */
function tipi(lista) {
  const t = lista.filter((p) => p.cat === 'tshirt').length;
  const f = lista.filter((p) => p.cat === 'hoodie').length;
  return [t && 'T-Shirt', f && (f === 1 ? 'Felpa' : 'Felpe')].filter(Boolean).join(' e ');
}
function conteggio(lista) {
  const t = lista.filter((p) => p.cat === 'tshirt').length;
  const f = lista.filter((p) => p.cat === 'hoodie').length;
  return [t && quanti(t, 't-shirt', 't-shirt'), f && quanti(f, 'felpa', 'felpe')].filter(Boolean).join(' e ');
}
function prezzi(lista) {
  return ['tshirt', 'hoodie'].map((cat) => {
    const v = [...new Set(lista.filter((p) => p.cat === cat).map((p) => p.price))].sort((a, b) => a - b);
    if (!v.length) return '';
    const n = lista.filter((p) => p.cat === cat).length;
    const nomi = cat === 'hoodie' ? (n === 1 ? 'felpa' : 'felpe') : 't-shirt';
    return `${nomi} ${v.length > 1 ? `da ${v[0]}` : v[0]} €`;
  }).filter(Boolean).join(', ');
}
const maiuscola = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function card(p, subito) {
  const caricamento = subito ? 'fetchpriority="high"' : 'loading="lazy"';
  return `<a class="p-card" href="${scheda(p)}">
          <div class="p-card-img-wrap">
            <img class="p-card-img" src="${esc(foto(p.imgB, 600))}" alt="${esc(`${p.name}, ${tipo(p)} ${p.series} vista da dietro`)}" ${caricamento} decoding="async">
            ${p.imgW ? `<img class="p-card-img-alt" src="${esc(foto(p.imgW, 600))}" alt="${esc(`${p.name}, ${tipo(p)} ${p.series} indossata`)}" loading="lazy" decoding="async">` : ''}
            <span class="p-card-badge">${p.cat === 'hoodie' ? 'FELPA' : 'T-SHIRT'}</span>
          </div>
          <div class="p-card-info">
            <h3 class="p-card-name">${esc(p.name)}</h3>
            <span class="p-card-series">${esc(p.series)}</span>
            <div class="p-card-footer"><span class="p-card-price">€${p.price}</span><span class="p-card-btn" aria-hidden="true">→</span></div>
          </div>
        </a>`;
}

function griglia(titolo, lista, primo) {
  if (!lista.length) return '';
  return `
      <section class="coll-sezione">
        <h2 class="coll-h2">${esc(titolo)}</h2>
        <div class="all-products-grid">
        ${lista.map((p, i) => card(p, primo && i === 0)).join('\n        ')}
        </div>
      </section>`;
}

const legami = (lista) => `<ul class="coll-legami">${lista.map((c) => `<li><a href="/collezioni/${c.slug}">${esc(c.nome)}</a></li>`).join('')}</ul>`;

function briciole(voci) {
  const html = `<nav class="coll-briciole" aria-label="Percorso">${voci.map((v, i) =>
    i === voci.length - 1 ? `<span aria-current="page">${esc(v.nome)}</span>` : `<a href="${v.url}">${esc(v.nome)}</a>`).join(' <span aria-hidden="true">/</span> ')}</nav>`;
  const ld = {
    '@context': 'https://schema.org', '@type': 'BreadcrumbList',
    itemListElement: voci.map((v, i) => ({ '@type': 'ListItem', position: i + 1, name: v.nome, item: SITE + v.url }))
  };
  return { html, ld };
}

function paginaCollezione(c) {
  const lista = prodottiDi(c);
  const url = `${SITE}/collezioni/${c.slug}`;
  const h1 = `${tipi(lista)} ${c.nome}`;
  const title = `${h1}${c.opera ? ` (${c.opera})` : ''} | IkariTokyo`;
  const desc = `${maiuscola(conteggio(lista))} ${c.nome}${c.opera ? ` da ${c.opera}` : ''}: ${c.cita}. ${maiuscola(prezzi(lista))}. Spedizione in Italia ed Europa.`;
  const madre = c.serie ? trova(c.serie) : null;
  const b = briciole([
    { nome: 'Home', url: '/' }, { nome: 'Collezioni', url: '/collezioni' },
    ...(madre ? [{ nome: madre.nome, url: `/collezioni/${madre.slug}` }] : []),
    { nome: c.nome, url: `/collezioni/${c.slug}` }
  ]);
  const vicine = COLLEZIONI.filter((x) => x !== c && prodottiDi(x).length);
  const figlie = vicine.filter((x) => x.serie === c.slug);
  const haTshirt = lista.some((p) => p.cat === 'tshirt');
  const ld = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', '@id': url, url, name: h1, description: desc, inLanguage: 'it-IT',
    isPartOf: { '@id': `${SITE}/#website` },
    mainEntity: {
      '@type': 'ItemList', numberOfItems: lista.length,
      itemListElement: lista.map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: `${p.name} — ${tipo(p)}`, url: SITE + scheda(p) }))
    }
  };
  const corpo = `
      ${b.html}
      <h1 class="coll-titolo">${esc(h1)}</h1>
      <div class="coll-intro">
        ${c.testo.map((t) => `<p>${testo(t)}</p>`).join('\n        ')}
      </div>
      <dl class="coll-dati">
        <div><dt>In catalogo</dt><dd>${esc(conteggio(lista))}</dd></div>
        <div><dt>Prezzi</dt><dd>${esc(prezzi(lista))}</dd></div>
        <div><dt>Taglie</dt><dd>${esc(taglie(lista))}</dd></div>
        <div><dt>Spedizione</dt><dd><a href="/spedizione">Italia ed Europa, tempi e costi</a></dd></div>
      </dl>
      ${figlie.length ? `<div class="coll-altre"><h2 class="coll-h2">Per personaggio</h2>${legami(figlie)}</div>` : ''}
      ${griglia(`T-shirt ${c.nome}`, lista.filter((p) => p.cat === 'tshirt'), true)}
      ${griglia(`${lista.filter((p) => p.cat === 'hoodie').length === 1 ? 'Felpa' : 'Felpe'} ${c.nome}`, lista.filter((p) => p.cat === 'hoodie'), !haTshirt)}
      <p class="coll-nota">${haTshirt ? 'Le t-shirt sono in 100% cotone ringspun pettinato da 180 g/m². ' : ''}Tutti i capi hanno vestibilità unisex e la grafica grande sulla schiena. Sono creazioni IkariTokyo ispirate a ${esc(c.opera || c.nome)} e non fanno parte del merchandise ufficiale della serie.</p>
      <div class="coll-altre"><h2 class="coll-h2">Altre collezioni</h2>${legami(vicine.filter((x) => !figlie.includes(x)))}</div>`;
  return pagina({ title, desc, url, image: foto((lista[0].imgW || lista[0].imgB), 1200), corpo, ld: [ld, b.ld] });
}

function taglie(lista) {
  return [['tshirt', 't-shirt'], ['hoodie', 'felpe']].map(([cat, nome]) => {
    const p = lista.find((x) => x.cat === cat);
    return p ? `${nome} ${p.sizes[0]}–${p.sizes[p.sizes.length - 1]}` : '';
  }).filter(Boolean).join(', ');
}

function paginaIndice() {
  const url = `${SITE}/collezioni`;
  const attive = COLLEZIONI.filter((c) => prodottiDi(c).length);
  const serie = attive.filter((c) => c.tipo === 'serie');
  const personaggi = attive.filter((c) => c.tipo === 'personaggio');
  const altri = products.filter((p) => !serie.some((c) => c.filtro(p)));
  const gruppi = [...new Set(altri.map((p) => p.series))].sort((a, b) => a.localeCompare(b, 'it'));
  const title = 'Collezioni Anime per Serie e Personaggio | IkariTokyo';
  const desc = `T-shirt e felpe anime IkariTokyo per serie e personaggio: ${serie.slice(0, 3).map((c) => c.nome).join(', ')} e altre. ${products.length} capi, spedizione in Italia ed Europa.`;
  const b = briciole([{ nome: 'Home', url: '/' }, { nome: 'Collezioni', url: '/collezioni' }]);
  const ld = {
    '@context': 'https://schema.org', '@type': 'CollectionPage', '@id': url, url, name: 'Collezioni IkariTokyo', description: desc, inLanguage: 'it-IT',
    isPartOf: { '@id': `${SITE}/#website` },
    mainEntity: {
      '@type': 'ItemList', numberOfItems: attive.length,
      itemListElement: attive.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.nome, url: `${SITE}/collezioni/${c.slug}` }))
    }
  };
  const voce = (c) => {
    const l = prodottiDi(c);
    return `<li><a href="/collezioni/${c.slug}"><span class="coll-voce-nome">${esc(c.nome)}</span><span class="coll-voce-dati">${esc(conteggio(l))}</span></a></li>`;
  };
  const corpo = `
      ${b.html}
      <h1 class="coll-titolo">Collezioni</h1>
      <div class="coll-intro"><p>${products.length} capi in catalogo, ${esc(conteggio(products))}, ordinati per serie e per personaggio.</p></div>
      <section class="coll-sezione"><h2 class="coll-h2">Per serie</h2><ul class="coll-indice">${serie.map(voce).join('')}</ul></section>
      <section class="coll-sezione"><h2 class="coll-h2">Per personaggio</h2><ul class="coll-indice">${personaggi.map(voce).join('')}</ul></section>
      <section class="coll-sezione"><h2 class="coll-h2">Altre serie</h2><dl class="coll-altre-serie">${gruppi.map((g) =>
    `<div><dt>${esc(g === 'Multi-Anime' ? 'Più serie insieme' : g)}</dt><dd>${altri.filter((p) => p.series === g).map((p) => `<a href="${scheda(p)}">${esc(`${p.name}, ${tipo(p)}`)}</a>`).join('')}</dd></div>`).join('')}</dl></section>`;
  return pagina({ title, desc, url, image: OG_IMAGE, corpo, ld: [ld, b.ld] });
}

function paginaAssente() {
  return pagina({
    title: 'Collezione non trovata | IkariTokyo', desc: 'Questa collezione non esiste o non è più in catalogo.', url: null, image: OG_IMAGE, ld: [],
    corpo: `
      <h1 class="coll-titolo">Collezione non trovata</h1>
      <div class="coll-intro"><p>Questa collezione non esiste o non è più in catalogo. <a href="/collezioni">Vedi tutte le collezioni</a>.</p></div>`
  });
}

function pagina({ title, desc, url, image, corpo, ld }) {
  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(desc)}">
  ${url ? `<link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">` : '<meta name="robots" content="noindex">'}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="IkariTokyo">
  <meta property="og:locale" content="it_IT">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(desc)}">
  <meta property="og:image" content="${esc(image)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(desc)}">
  <meta name="twitter:image" content="${esc(image)}">
  ${ld.map(json).join('\n  ')}
  <link rel="icon" type="image/jpeg" href="/assets/favicon.jpg">
  <link rel="apple-touch-icon" href="/assets/favicon.jpg">
  <link rel="preconnect" href="https://res.cloudinary.com">
  <link rel="stylesheet" href="/style.css">
  <link rel="stylesheet" href="/collezioni.css">
  <script>try{if(localStorage.getItem('ikari-theme')==='dark')document.documentElement.classList.add('dark')}catch(e){}</script>
  <script defer src="/_vercel/insights/script.js"></script>
  <script defer src="/_vercel/speed-insights/script.js"></script>
  <script defer src="/collezioni.js"></script>
</head>
<body>

  <header class="nav" id="nav">
    <a href="/" class="nav-logo">
      <img src="/assets/logo.png" alt="IkariTokyo" class="nav-logo-img nav-logo-light">
      <img src="/assets/logo-dark.png" alt="IkariTokyo" class="nav-logo-img nav-logo-dark">
      <span class="nav-logo-text">IkariTokyo</span>
    </a>
    <div class="nav-center"><span>COLLEZIONI</span></div>
    <div class="nav-right">
      <a href="/#prodotti" class="nav-link">ACQUISTA ORA</a>
      <button class="theme-toggle" id="themeToggle" aria-label="Cambia tema">
        <svg class="theme-icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
          <defs><mask id="moonMask"><rect width="100%" height="100%" fill="white"/><circle class="moon-cutout" cx="33" cy="0" r="9" fill="black"/></mask></defs>
          <circle class="sun-body" cx="12" cy="12" r="5" fill="currentColor" stroke="none" mask="url(#moonMask)"/>
          <g class="sun-rays">
            <line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/>
            <line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/>
            <line x1="5.64" y1="5.64" x2="4.22" y2="4.22"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>
            <line x1="5.64" y1="18.36" x2="4.22" y2="19.78"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>
          </g>
        </svg>
      </button>
      <a href="/cart" class="nav-link nav-cart-btn">CARRELLO <span class="cart-count-badge" id="cartCount">0</span></a>
    </div>
  </header>

  <main class="coll-pagina">
    <div class="coll-dentro">${corpo}
    </div>
  </main>

  <footer class="footer">
    <div class="footer-brand-row">
      <div class="footer-tagline"><p>IKARITOKYO<br>UN'ESPRESSIONE MODERNA DELL'ANIME</p></div>
    </div>
    <div class="footer-divider"></div>
    <div class="footer-grid">
      <div class="footer-col">
        <h4>INDICE DEL SITO</h4>
        <a href="/#prodotti">ACQUISTA ORA</a>
        <a href="/">HOME</a>
        <a href="/collezioni">COLLEZIONI</a>
        <a href="/about">CHI SIAMO</a>
      </div>
      <div class="footer-col">
        <h4>SOCIAL</h4>
        <a href="https://www.tiktok.com/@egovtm25" target="_blank" rel="noopener">TIKTOK</a>
      </div>
      <div class="footer-col">
        <h4>CONTATTACI</h4>
        <a href="mailto:info@ikaritokyo.it">INFO@IKARITOKYO.IT</a>
      </div>
      <div class="footer-col">
        <h4>LEGALE</h4>
        <a href="/privacy-policy">PRIVACY POLICY</a>
        <a href="/rimborsi">RIMBORSI</a>
        <a href="/spedizione">SPEDIZIONE</a>
        <a href="/termini-servizio">TERMINI DI SERVIZIO</a>
      </div>
    </div>
    <div class="footer-bottom">
      <span>TUTTI I DIRITTI RISERVATI _ IKARI©2026</span>
      <span>WEBSITE BY <a href="https://www.raiseyouraudience.com" target="_blank" rel="noopener">RYA</a></span>
    </div>
  </footer>
</body>
</html>
`;
}

/* Lo slug sta nel percorso; se la funzione è chiamata direttamente, in ?slug=. */
function slugRichiesto(req) {
  const u = new URL(req.url, SITE);
  const m = u.pathname.match(/^\/collezioni(?:\/([^/]*))?\/?$/);
  if (m) return m[1] || (req.query && req.query.slug) || '';
  return u.searchParams.get('slug') || '';
}

module.exports = (req, res) => {
  let slug = '?';
  try {
    slug = slugRichiesto(req);
  } catch (e) {
    /* URL malformato: pagina 404 */
  }
  const c = slug ? trova(slug) : null;
  const assente = slug && !c;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', assente ? 'public, max-age=0, must-revalidate' : 'public, s-maxage=86400, stale-while-revalidate=604800');
  res.statusCode = assente ? 404 : 200;
  res.end(assente ? paginaAssente() : c ? paginaCollezione(c) : paginaIndice());
};
