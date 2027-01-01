// The README's banner and framed pictures, made from real pictures of the office:
//
//   <electron> scripts/readme-art.cjs <shots-dir> [out-dir = docs/assets]
//
// <shots-dir> holds what `scripts/readme-shots.cjs` took (and, for the pictures of windows, the screenshots of a run
// of the UI suite: `node tests/ui/run.mjs --out <dir>`). Each picture here is a page — the screenshot on a
// plain ground — drawn by the browser and saved as a picture. Nothing in a screenshot is retouched: what is added is around it.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const [shotsDir, outArg] = process.argv.slice(2);
if (!shotsDir) {
  console.error('usage: electron scripts/readme-art.cjs <shots-dir> [out-dir]');
  process.exit(2);
}
const root = path.join(__dirname, '..');
const outDir = path.resolve(outArg || path.join(root, 'docs/assets'));
const shot = (name) => pathToFileURL(path.join(path.resolve(shotsDir), name)).href;
const LOGO = fs.readFileSync(path.join(root, 'docs/assets/logo.svg'), 'utf8').replace(/<\?xml[^>]*>/, '');

// Inter is the office's own typeface. Where it is not installed, README_FONTS=<a css file with @font-face> brings it.
const FONT = `"Inter", "Avenir Next", "Helvetica Neue", sans-serif`;
const BASE = `
  ${process.env.README_FONTS ? fs.readFileSync(process.env.README_FONTS, 'utf8') : ''}
  * { box-sizing: border-box; }
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0d1117; font-family: ${FONT}; color: #fff; }
  .logo svg { width: 100%; height: 100%; display: block; }
`;

/** The banner: the name and one sentence, the office beside them. */
function banner(o) {
  return `<style>${BASE}
    body { width: 1600px; height: 560px; position: relative; }
    .bg { position: absolute; inset: 0; background: url("${shot(o.image)}") ${o.at} / ${o.zoom} no-repeat; }
    .fade { position: absolute; inset: 0; background: linear-gradient(90deg, #0d1117 0%, #0d1117 36%, rgba(13,17,23,0.86) 46%, rgba(13,17,23,0.12) 66%, rgba(13,17,23,0) 100%); }
    .name { position: absolute; left: 84px; top: 148px; display: flex; align-items: center; gap: 24px; font-weight: 700; font-size: 76px; letter-spacing: -0.035em; line-height: 1; }
    .logo { width: 84px; height: 84px; }
    .what { position: absolute; left: 86px; top: 272px; width: 600px; font-weight: 500; font-size: 33px; line-height: 1.32; letter-spacing: -0.012em; color: #e6edf3; }
    .more { position: absolute; left: 86px; top: 382px; width: 560px; font-size: 21px; line-height: 1.5; color: #9aa7b8; }
  </style>
  <div class="bg"></div><div class="fade"></div>
  <div class="name"><div class="logo">${LOGO}</div>Orchffice</div>
  <div class="what">${o.what}</div>
  <div class="more">${o.more}</div>`;
}

/** A screenshot, or phones side by side, on a plain dark ground. */
function card(o) {
  return `<style>${BASE}
    body { width: 1600px; height: ${o.height}px; display: flex; align-items: center; justify-content: center; gap: 56px; background: linear-gradient(160deg, #1a2233 0%, #10151f 100%); }
    img { display: block; object-fit: cover; object-position: top; border: 1px solid rgba(255,255,255,0.14); box-shadow: 0 24px 60px rgba(0,0,0,0.45); }
    .window { width: 1480px; height: ${o.height - 120}px; border-radius: 14px; }
    .phone { width: 372px; height: 805px; border-radius: 34px; }
  </style>
  ${o.phones ? o.phones.map((f) => `<img class="phone" src="${shot(f)}">`).join('') : `<img class="window" src="${shot(o.image)}">`}`;
}

/** Every picture of a folder on one page, small: for choosing. */
function sheet(files) {
  return `<style>${BASE} body { width: 1600px; padding: 10px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; height: auto; overflow: visible; }
    figure { margin: 0; } img { width: 100%; display: block; } figcaption { font: 600 15px/1.4 Menlo, monospace; color: #cbd5f5; }</style>
    ${files.map((f) => `<figure><img src="${shot(f)}"><figcaption>${f}</figcaption></figure>`).join('')}`;
}

// What each picture shows is what the office does; the words around it are the README's own.
const ASSETS = process.env.README_SHEET ? [] : JSON.parse(fs.readFileSync(path.join(root, 'docs/assets/readme-art.json'), 'utf8'));

// One window per picture: closing one must not end the program.
app.on('window-all-closed', () => undefined);

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'readme-art-'));
  const render = async (name, width, height, html) => {
    const win = new BrowserWindow({ width, height, useContentSize: true, show: false, frame: false, webPreferences: { backgroundThrottling: false, webSecurity: false } });
    const file = path.join(tmp, `${name}.html`);
    fs.writeFileSync(file, `<!doctype html><meta charset="utf-8">${html}`);
    await win.loadFile(file);
    await win.webContents.executeJavaScript(`Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))).then(() => document.fonts.ready).then(() => true)`);
    await new Promise((r) => setTimeout(r, 400));
    if (!height) {
      const h = await win.webContents.executeJavaScript(`document.documentElement.scrollHeight`);
      win.setContentSize(width, Math.min(h, 8000));
      await new Promise((r) => setTimeout(r, 300));
    }
    // JPEG: these are photographs of a 3D scene with flat lettering on top; a tenth of the size of a PNG and no visible loss.
    const image = await win.webContents.capturePage();
    const file2 = name === 'contact-sheet' ? `${name}.png` : `${name}.jpg`;
    fs.writeFileSync(path.join(outDir, file2), name === 'contact-sheet' ? image.toPNG() : image.toJPEG(90));
    win.destroy();
    console.log(file2);
  };
  try {
    if (process.env.README_SHEET) {
      const files = fs.readdirSync(shotsDir).filter((f) => /\.(png|jpg)$/.test(f) && (process.env.README_SHEET === '1' || new RegExp(process.env.README_SHEET).test(f))).sort();
      await render('contact-sheet', 1600, 0, sheet(files));
    }
    // README_ONLY=<pattern>: only the pictures whose name matches (the others' screenshots need not be at hand).
    for (const a of ASSETS.filter((x) => !process.env.README_ONLY || new RegExp(process.env.README_ONLY).test(x.name))) {
      if (a.kind === 'banner') await render(a.name, 1600, 560, banner(a));
      else await render(a.name, 1600, a.height, card(a));
    }
  } catch (e) {
    console.error(String(e && e.stack));
    process.exitCode = 1;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  app.quit();
});
