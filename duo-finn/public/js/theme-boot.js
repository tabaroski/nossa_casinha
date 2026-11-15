// Aplica o tema antes de pintar a página (evita piscar branco no modo escuro)
try {
  var t = localStorage.getItem('duofinn:theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', t);
} catch (e) { /* sem acesso ao armazenamento */ }
