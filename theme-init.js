try {
  const saved = localStorage.getItem('theme');
  const dark = saved === 'dark' || (saved === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.dataset.theme = 'dark';
} catch { /* Ignore storage access errors. */ }
