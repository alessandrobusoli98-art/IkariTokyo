/*
 * Pagine collezione (/collezioni/<slug>): una per ogni serie o personaggio con
 * almeno tre capi in catalogo. Qui stanno solo i testi e il criterio con cui si
 * scelgono i prodotti; nomi, prezzi, taglie, foto e conteggi arrivano sempre da
 * api/products.data.js, quindi un capo nuovo compare da solo.
 *
 * Nei testi [[id|parole]] diventa un link alla scheda del prodotto (se il
 * prodotto esce dal catalogo restano le parole). Dopo ogni modifica:
 *   npm run seo        rigenera sitemap.xml, llms.txt e i link della home
 *   npm run seo:check  controlla soltanto
 *
 * Regola sui testi: descrizioni nostre dei capi. Niente battute, dialoghi o
 * trame copiate dalle opere, niente immagini oltre alle foto dei prodotti.
 */
const products = require('../products.data.js');

const serie = (nome) => (p) => p.series === nome;
const nome = (re) => (p) => re.test(p.name);

const COLLEZIONI = [
  {
    slug: 'one-piece', tipo: 'serie', nome: 'One Piece', filtro: serie('One Piece'),
    cita: 'Luffy, Zoro e Chopper',
    testo: [
      'La collezione più ampia del catalogo ruota attorno a tre personaggi. Luffy compare soprattutto nella versione Gear 5, con lettere a tutta altezza dietro il ritratto ([[ts-14|t-shirt]] e [[hd-20|felpa]] nere) oppure mentre solleva un bilanciere sulla [[ts-13|t-shirt bianca]].',
      'Zoro passa dal manifesto da ricercato in bianco e nero al tratto a pennello con tagli rossi della [[hd-11|felpa bianca]]. La nota di colore è la [[ts-38|t-shirt di Chopper]], rosa su nero.'
    ]
  },
  {
    slug: 'demon-slayer', tipo: 'serie', nome: 'Demon Slayer', filtro: serie('Demon Slayer'),
    cita: 'Rengoku, Akaza, Zenitsu e Inosuke',
    testo: [
      'Qui il colore distingue i personaggi: rosso per [[ts-18|Rengoku]], giallo e oro per [[ts-27|Zenitsu]], azzurro per [[ts-19|Inosuke]], fucsia per [[ts-17|Akaza]]. Quasi tutte le grafiche affiancano al ritratto grandi caratteri giapponesi.',
      'Chi preferisce qualcosa di più discreto può guardare la [[ts-47|t-shirt Flame Hashira]], con un volto a linee sottili su base vintage. Akaza e Inosuke esistono anche in felpa nera con cappuccio.'
    ]
  },
  {
    slug: 'jujutsu-kaisen', tipo: 'serie', nome: 'Jujutsu Kaisen', filtro: serie('Jujutsu Kaisen'),
    cita: 'Gojo Satoru e Mahoraga',
    testo: [
      'Gojo Satoru è il protagonista: ritratto dai toni freddi con la scritta Limitless su [[ts-1|t-shirt]] e [[hd-1|felpa]] nere, figura capovolta e lettere blu elettrico sulla [[ts-55|t-shirt chiara The Honored One]].',
      'La [[ts-46|t-shirt Mahoraga]] cambia registro: disegno al tratto nero su fondo chiaro, con pochi dettagli dorati.'
    ]
  },
  {
    slug: 'my-hero-academia', tipo: 'serie', nome: 'My Hero Academia', filtro: serie('My Hero Academia'),
    cita: 'Deku e Bakugo',
    testo: [
      'Una collezione tutta su base bianca. [[ts-3|Bakugo]] e [[ts-4|Deku]] condividono la stessa impostazione, figura intera davanti a un riquadro rosso, e funzionano bene in coppia. Bakugo è disponibile anche come [[hd-2|felpa bianca]].',
      'La [[ts-41|t-shirt One For All 100%]] è la più vicina alla pagina di un fumetto, in solo bianco e nero; la [[ts-30|t-shirt Midoriya]] è la più colorata.'
    ]
  },
  {
    slug: 'chainsaw-man', tipo: 'serie', nome: 'Chainsaw Man', filtro: serie('Chainsaw Man'),
    cita: 'Denji e Power',
    testo: [
      'Solo capi neri, con colori accesi in primo piano. Arancio e giallo da tramonto per la grafica di [[ts-7|Denji]], che torna identica sulla [[hd-3|felpa con cappuccio]]; fucsia pieno per [[ts-8|Power]].',
      'La [[ts-6|t-shirt Chainsaw Man Purple]] lavora sul viola e sul titolo in giapponese in verticale, mentre la [[ts-5|t-shirt di gruppo]] mette insieme più personaggi.'
    ]
  },
  {
    slug: 'naruto', tipo: 'serie', nome: 'Naruto', filtro: serie('Naruto'),
    cita: 'Itachi, Rock Lee e Jiraiya',
    testo: [
      'Il clan Uchiha occupa due t-shirt nere: [[ts-9|Itachi]], sagoma scura dentro un ventaglio rosso e bianco, e [[ts-10|Sharingan]], composta a riquadri con dettagli rossi.',
      'Rock Lee e Jiraiya sono disponibili sia in t-shirt sia in felpa: [[ts-11|Rock Lee]] in bianco, con vignette in scala di grigi, [[ts-12|Jiraiya]] in nero, con la figura bianca che riempie la schiena.'
    ]
  },
  {
    slug: 'dragon-ball', tipo: 'serie', nome: 'Dragon Ball', filtro: serie('Dragon Ball Super'),
    cita: 'Broly, Vegeta e Goku Black',
    testo: [
      'Tre personaggi e tre stili. [[ts-36|Broly]] è un disegno fitto in bianco e nero, da scegliere su base nera o [[ts-37|bianca]]. [[ts-50|Vegeta]] è solo contorno, con caratteri rossi a lato: la grafica più leggera del gruppo.',
      'L’unica felpa è [[hd-8|Goku Black]], nera, con un pannello rosso pieno sulla schiena.'
    ]
  },
  {
    slug: 'solo-leveling', tipo: 'serie', nome: 'Solo Leveling', filtro: serie('Solo Leveling'),
    cita: 'Arise e Keep Leveling',
    testo: [
      'Due grafiche su capi neri. Arise, un riquadro color sabbia con la scritta lilla a pennello, è disponibile come [[ts-29|t-shirt]] e come [[hd-17|felpa]].',
      'La [[hd-7|felpa Solo Leveling]] è la più carica: volto diviso a metà, blu e viola, sotto la scritta Keep Leveling.'
    ]
  },
  {
    slug: 'zoro', tipo: 'personaggio', nome: 'Zoro', opera: 'One Piece', serie: 'one-piece', filtro: nome(/\bzoro\b/i),
    cita: 'manifesto Wanted, tratto a pennello e base vintage',
    testo: [
      'Per Roronoa Zoro ci sono grafiche molto diverse tra loro. Il manifesto da ricercato in grigio su nero è disponibile come [[ts-15|t-shirt]] e come [[hd-12|felpa]]; la [[ts-34|t-shirt con la sagoma e le spade]] punta su luce e fumo, senza colore.',
      'In bianco ci sono due felpe: [[hd-11|una a pennellate nere e rosse]], [[hd-13|l’altra con ritratto in cornice e scritta verde]]. La [[ts-53|t-shirt Greatest Swordsman]] unisce tratto nero e scritte bianche su marrone vintage.'
    ]
  },
  {
    slug: 'luffy', tipo: 'personaggio', nome: 'Luffy', opera: 'One Piece', serie: 'one-piece', filtro: nome(/\bluffy\b/i),
    cita: 'Gear 5, Nika e Wanted',
    testo: [
      'Il tema dominante è il Gear 5. La grafica Nika, ritratto chiaro e lettere sabbia, si trova su [[ts-14|t-shirt nera]] e [[hd-20|felpa nera]]; la [[hd-18|felpa bianca]] ne riprende lo schema con il nome scritto in verticale.',
      'Per un capo più ironico ci sono la [[ts-13|t-shirt con il bilanciere]] e la [[ts-45|t-shirt Reaction]]. La [[hd-19|felpa Wanted]] aggiunge il viola.'
    ]
  },
  {
    slug: 'gojo', tipo: 'personaggio', nome: 'Gojo Satoru', opera: 'Jujutsu Kaisen', serie: 'jujutsu-kaisen', filtro: nome(/\bgojo\b/i),
    cita: 'Limitless e The Honored One',
    testo: [
      'Due idee grafiche. Limitless è un ritratto in toni freddi davanti a lettere azzurre in solo contorno, uguale su [[ts-1|t-shirt nera]] e [[hd-1|felpa nera]].',
      'The Honored One, sulla [[ts-55|t-shirt chiara]], capovolge la figura e lascia parlare il testo in blu elettrico.'
    ]
  },
  {
    slug: 'deku', tipo: 'personaggio', nome: 'Deku', opera: 'My Hero Academia', serie: 'my-hero-academia', filtro: nome(/\b(deku|midoriya)\b/i),
    cita: 'Full Cowl, Midoriya e riquadro rosso',
    testo: [
      'Izuku Midoriya in tre versioni, tutte su t-shirt bianca. La [[ts-4|prima]] lo mostra a figura intera davanti a un riquadro rosso, abbinabile alla [[ts-3|t-shirt di Bakugo]].',
      'La [[ts-40|Full Cowl]] ha un tratto nervoso con tocchi gialli, verdi e rossi. La [[ts-30|Midoriya]] è un’inquadratura ravvicinata, con il pugno in primo piano.'
    ]
  },
  {
    slug: 'akaza', tipo: 'personaggio', nome: 'Akaza', opera: 'Demon Slayer', serie: 'demon-slayer', filtro: nome(/\bakaza\b/i),
    cita: 'grafica azzurra e grafica fucsia',
    testo: [
      'Due grafiche, entrambe su nero. La [[ts-16|prima t-shirt]] è azzurra, con il nome in giapponese sopra la figura, stretta e verticale.',
      'La seconda è un ritratto in bianco e nero con caratteri fucsia: si trova sulla [[ts-17|t-shirt v2]] e sulla [[hd-22|felpa con cappuccio]].'
    ]
  }
];

const quanti = (n, uno, tanti) => `${n} ${n === 1 ? uno : tanti}`;

function prodottiDi(c) {
  return products.filter(c.filtro);
}
function trova(slug) {
  return COLLEZIONI.find((c) => c.slug === slug && prodottiDi(c).length) || null;
}
/* La pagina della serie a cui appartiene un prodotto, se esiste. */
function serieDi(p) {
  return COLLEZIONI.find((c) => c.tipo === 'serie' && c.filtro(p)) || null;
}

module.exports = { COLLEZIONI, products, prodottiDi, trova, serieDi, quanti };
