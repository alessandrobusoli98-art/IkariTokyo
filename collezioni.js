/* Pagine /collezioni: tema chiaro/scuro e numero di capi nel carrello. */
(function () {
  document.getElementById('themeToggle')?.addEventListener('click', () => {
    const isDark = document.documentElement.classList.toggle('dark');
    localStorage.setItem('ikari-theme', isDark ? 'dark' : 'light');
  });

  function aggiornaCarrello() {
    let cart = [];
    try { cart = JSON.parse(localStorage.getItem('ikari-cart') || '[]'); } catch (e) { /* carrello illeggibile: resta 0 */ }
    document.getElementById('cartCount').textContent = cart.reduce((s, i) => s + i.qty, 0);
  }
  aggiornaCarrello();
  window.addEventListener('pageshow', aggiornaCarrello);
})();
