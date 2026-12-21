(function() {
  var theme = 'light';
  try {
    var stored = localStorage.getItem('ts-theme');
    if (stored === 'light' || stored === 'dark' || stored === 'system') theme = stored;
  } catch { /* Keep the default when browser storage is unavailable. */ }
  var isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  var meta = document.getElementById('theme-color-meta');
  if (isDark) {
    document.documentElement.classList.add('dark');
    document.documentElement.classList.remove('light');
    document.documentElement.style.backgroundColor = '#0B0D12';
    if (meta) meta.setAttribute('content', '#0B0D12');
  } else {
    document.documentElement.classList.add('light');
    document.documentElement.classList.remove('dark');
    document.documentElement.style.backgroundColor = '#F7F8FA';
    if (meta) meta.setAttribute('content', '#F7F8FA');
  }
  var fontLink = document.getElementById('ts-fonts');
  if (fontLink) {
    var activateFonts = function() { fontLink.media = 'all'; };
    if (fontLink.sheet) activateFonts();
    else fontLink.addEventListener('load', activateFonts, { once: true });
  }
})();
