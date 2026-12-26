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
  // The desktop app's window before this one played it already: it goes on from there.
  var began = Date.now();
  if (app && app.startedAt > began - 600000 && app.startedAt < began) began = app.startedAt;
  box.dataset.from = began;
  page.dataset.start = 'on';
  orchShow(box, began, 900);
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
    box.dataset.off = '';
    document.getElementById('start-say').textContent = 'The office could not be loaded.';
    document.getElementById('start-again').hidden = false;
  });
  document.getElementById('start-again').addEventListener('click', function () {
    location.reload();
  });
})();
