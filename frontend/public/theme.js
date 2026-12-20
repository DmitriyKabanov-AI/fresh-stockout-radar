(() => {
  let theme;
  try { theme = localStorage.getItem('radar-theme'); } catch { /* private browsing */ }
  if (theme !== 'light' && theme !== 'dark') {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
})();
