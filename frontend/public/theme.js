// Тема ставится до первой отрисовки, чтобы страница не мигала.
(function () {
  var saved = null;
  try { saved = localStorage.getItem('radar-theme'); } catch (e) { /* хранилище недоступно */ }
  var dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
})();
