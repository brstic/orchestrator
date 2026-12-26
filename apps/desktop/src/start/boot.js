// Put into index.html as it is, right behind the picture it decides about (start-page.ts, docs/START.md): runs before the
// first paint, long before the app. Plain old JavaScript: nothing compiles it.
(function () {
  var page = document.documentElement;
  var box = document.getElementById('start');
  var app = window.orchestrator;
  function kept(key) {
    try {
      return localStorage.getItem(key) || '';
    } catch (e) {
      return '';
    }
  }
  // Only the office itself, its chat and a phone's. Not the portal, a website's chat or a vault link (as main.tsx tells them apart),
  // and not in front of the sign-in page, which is what comes when nobody is signed in here.
  if (/^\/(rent\/?$|r\/|embed\/|reveal\/?$)/.test(location.pathname)) return box.remove();
  if (!((app && app.token) || kept('orch.token') || /[?&]token=[^&]/.test(location.search))) return box.remove();
  var theme;
  try {
    theme = JSON.parse(kept(app ? 'orch.prefs.radio' : 'orch.prefs')).theme;
  } catch (e) {}
  if (theme !== 'light' && theme !== 'dark') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  // The desktop app's window before this one played it already: it goes on from there.
  var played = app && app.startedAt ? Date.now() - app.startedAt : 0;
  if (played > 0 && played < 600000) {
    box.style.setProperty('--t', -played + 'ms');
    box.dataset.lit = '';
  }
  page.dataset.start = theme;
  // A file of the app that does not arrive: said, with a way to try again, instead of an office that never opens.
  addEventListener(
    'error',
    function (e) {
      var t = e.target;
      if (t && (t.tagName === 'SCRIPT' || (t.tagName === 'LINK' && t.rel === 'stylesheet'))) dispatchEvent(new Event('orch:start-failed'));
    },
    true,
  );
  addEventListener('orch:start-failed', function () {
    if (page.dataset.start === undefined) return;
    delete box.dataset.lit;
    document.getElementById('start-say').textContent = 'The office could not be loaded.';
    document.getElementById('start-again').hidden = false;
  });
  document.getElementById('start-again').addEventListener('click', function () {
    location.reload();
  });
})();
