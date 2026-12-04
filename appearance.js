const themeButton = document.getElementById('theme-toggle');
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
const themeOrder = ['light', 'dark', 'system'];
const themeLabels = { light: '浅色', dark: '深色', system: '自动' };
const themeFullNames = { light: '浅色', dark: '深色', system: '跟随系统' };
let preference = 'light';

function normalizePreference(value) {
  return themeOrder.includes(value) ? value : 'light';
}

function mirrorTheme(value) {
  try { localStorage.setItem('theme', value); } catch { /* Ignore storage access errors. */ }
}

function nextPreference(current) {
  return themeOrder[(themeOrder.indexOf(current) + 1) % themeOrder.length];
}

function renderTheme() {
  const resolved = preference === 'system' ? (darkQuery.matches ? 'dark' : 'light') : preference;
  document.documentElement.dataset.theme = resolved;
  const next = nextPreference(preference);
  themeButton.textContent = themeLabels[preference];
  themeButton.title = `当前主题：${themeFullNames[preference]}，点击切换到${themeFullNames[next]}`;
  themeButton.setAttribute('aria-label', themeButton.title);
}

function applyTheme(value) {
  preference = normalizePreference(value);
  mirrorTheme(preference);
  renderTheme();
}

darkQuery.addEventListener('change', () => {
  if (preference === 'system') renderTheme();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.theme) applyTheme(changes.theme.newValue);
});

themeButton.addEventListener('click', async () => {
  themeButton.disabled = true;
  const next = nextPreference(preference);
  try {
    await chrome.storage.local.set({ theme: next });
    applyTheme(next);
  } catch (error) {
    console.warn('无法保存轻音匣的主题设置', error);
  } finally {
    themeButton.disabled = false;
  }
});

chrome.storage.local.get('theme').then(({ theme: saved }) => applyTheme(saved))
  .catch(error => console.warn('无法读取轻音匣的主题设置', error))
  .finally(() => { themeButton.disabled = false; });
