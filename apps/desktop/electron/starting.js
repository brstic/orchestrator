// The desktop app's page while it reaches the office opened at every start (main.cjs, `openStarting`; docs/START.md).
// The page itself, starting.html, is written by scripts/start-drawing.ts.
document.documentElement.dataset.start = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark';
document.getElementById('start-other').addEventListener('click', () => void window.orchConnect.other());
void window.orchConnect.context().then((ctx) => {
  if (ctx.office) document.getElementById('start-say').textContent = `Connecting to ${ctx.office}`;
});
