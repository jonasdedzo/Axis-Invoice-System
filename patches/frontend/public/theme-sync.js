/**
 * theme-sync.js
 * Reads Axis app's theme from localStorage ('axis-theme')
 * and applies it to ICS HTML element immediately (before page paint).
 * Runs as early as possible to prevent flash of wrong theme.
 */
(function () {
  function applyTheme(theme) {
    var root = document.documentElement;
    root.setAttribute('data-theme', theme);
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }

  // Apply on first load (synchronous - no flash)
  try {
    var stored = localStorage.getItem('axis-theme') || 'dark';
    applyTheme(stored);
  } catch (e) {}

  // Listen for cross-tab changes (when user switches in Axis app)
  window.addEventListener('storage', function (e) {
    if (e.key === 'axis-theme' && e.newValue) {
      applyTheme(e.newValue);
    }
  });

  // Poll every 1.5s to catch same-tab theme changes from Axis
  setInterval(function () {
    try {
      var current = localStorage.getItem('axis-theme') || 'dark';
      var existing = document.documentElement.getAttribute('data-theme');
      if (current !== existing) {
        applyTheme(current);
      }
    } catch (e) {}
  }, 1500);
})();
