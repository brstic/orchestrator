// What moves while the office starts (docs/START.md): a flight over a floor of light, between walls of terminals, to the
// mark. Drawn on a canvas in a worker, so that it goes on evenly while the page is busy with the app's own code. Inline
// in the page and nothing compiles it: `orchDraw` is handed to the worker as its text, so it uses nothing from outside.
function orchDraw(canvas, o, later) {
  var TAU = Math.PI * 2;
  var c = canvas.getContext('2d');
  var make = function () {
    return typeof document === 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas');
  };
  var art = make();
  var glow = [4, 12, 32].map(function (d) { return { d: d, el: make() }; });
  var zero = performance.now() - (Date.now() - o.from);
  var still = o.still, leaving = 0, over = false;
  var width = o.width, height = o.height, sharp = 1, last = 0, slow = 0, seen = 0;

  var clamp = function (v) { return v < 0 ? 0 : v > 1 ? 1 : v; };
  var mix = function (a, b, k) { return a + (b - a) * k; };
  var smooth = function (a, b, v) { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
  var out3 = function (k) { return 1 - Math.pow(1 - clamp(k), 3); };
  var out5 = function (k) { return 1 - Math.pow(1 - clamp(k), 5); };
  var spring = function (k) { k = clamp(k) - 1; return 1 + 2.4 * k * k * k + 1.4 * k * k; };
  var some = function (i) { var v = Math.sin(i * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };
  // The brand's violet, blue and teal; the baton's gold.
  var brand = [[139, 92, 246], [79, 125, 255], [34, 211, 197]];
  var tint = function (k, a) {
    k = clamp(k) * 2;
    var i = k < 1 ? 0 : 1;
    var p = brand[i].map(function (v, j) { return Math.round(mix(v, brand[i + 1][j], k - i)); });
    return 'rgba(' + p + ',' + a + ')';
  };
  var gold = function (a) { return 'rgba(255,209,102,' + a + ')'; };

  // As much of a line as is drawn by now (k: 0 to 1).
  function stroke(g, p, w, colour, k) {
    if (k <= 0) return;
    var lengths = [], all = 0, i;
    for (i = 1; i < p.length; i++) all += lengths[i] = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    var left = all * k;
    g.beginPath();
    g.moveTo(p[0][0], p[0][1]);
    for (i = 1; i < p.length && left > 0; i++) {
      var q = Math.min(1, left / lengths[i]);
      g.lineTo(mix(p[i - 1][0], p[i][0], q), mix(p[i - 1][1], p[i][1], q));
      left -= lengths[i];
    }
    g.lineWidth = w;
    g.strokeStyle = colour;
    g.lineCap = g.lineJoin = 'round';
    g.stroke();
  }

  function mark(g, x, y, s, t, a) {
    if (a <= 0) return;
    g.save();
    g.translate(x, y);
    g.scale(s, s);
    g.globalAlpha = a;
    var baton = out5((t - 0.55) / 0.35);
    if (baton > 0.02) {
      stroke(g, [[-116, 108], [120, -114]], 16, gold(1), baton);
      g.fillStyle = gold(1);
      g.beginPath();
      g.arc(-122, 114, 24 * Math.max(0, spring(baton * 3)), 0, TAU);
      g.fill();
    }
    stroke(g, [[-84, -60], [0, 6], [-84, 72]], 40, '#fff', out3((t - 0.65) / 0.3));
    if (t < 1.4 || still || t % 0.62 < 0.42) stroke(g, [[28, 76], [104, 76]], 40, '#fff', out3((t - 0.85) / 0.2));
    g.restore();
  }

  function word(g, W, y, size, k, a) {
    g.save();
    g.font = '800 ' + size + 'px Inter,-apple-system,"Segoe UI",system-ui,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    'ORCHESTRATOR'.split('').forEach(function (letter, i) {
      var q = out5(k * 1.9 - i * 0.07);
      if (q <= 0) return;
      g.globalAlpha = q * a;
      g.fillText(letter, W / 2 + (i - 5.5) * size * 1.02, y + (1 - q) * size * 1.4);
    });
    g.restore();
  }

  // t: seconds since the start. x: how far the way out has come, 0 to 1.
  function scene(g, W, H, t, x) {
    var u = H / 720, small = Math.min(u, W / 540), cx = W / 2, hy = H * 0.44, f = 520 * u;
    var rush = x * x * x, sp = t * 9 + rush * 16, rise = 0.35 + 0.65 * smooth(0, 0.5, t), i, z, a, b;
    var at = function (X, Y, Z) { return [cx + (X / Z) * f, hy + (Y / Z) * f]; };
    var path = function (points) {
      g.beginPath();
      points.forEach(function (p, n) { if (n) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    };
    g.globalCompositeOperation = 'lighter';
    var sky = g.createRadialGradient(cx, hy, 0, cx, hy, H * 0.75);
    sky.addColorStop(0, tint(0.35, 0.26 * rise));
    sky.addColorStop(0.4, tint(0.1, 0.12 * rise));
    sky.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sky;
    g.fillRect(0, 0, W, H);
    // the floor
    g.lineWidth = 1.4 * u;
    for (i = -14; i <= 14; i++) {
      g.strokeStyle = tint(0.5 + i / 22, 0.34 * rise);
      path([at(i * 0.9, 1.5, 1), at(i * 0.9, 1.5, 40)]);
      g.stroke();
    }
    for (i = 0; i < 40; i++) {
      z = i - (sp % 1) + 0.35;
      if (z < 0.5) continue;
      g.strokeStyle = tint(0.5, 0.55 * rise * (1 - z / 40));
      path([at(-13, 1.5, z), at(13, 1.5, z)]);
      g.stroke();
    }
    // the terminals, far ones first
    g.globalCompositeOperation = 'source-over';
    for (var n = 15; n >= 0; n--)
      for (var s = -1; s <= 1; s += 2) {
        var id = n + Math.floor(sp / 2.2);
        z = n * 2.2 - (sp % 2.2) + 0.9;
        if (z < 0.75) continue;
        var up = Math.max(0, spring((t - 0.02 - (15 - n) * 0.012 - 0.2 * some(id * 2 + s)) / 0.45));
        var h = (2.6 + 2.2 * some(id * 5 + s)) * up, X = s * (2.1 + 0.5 * some(id + s * 3)), k = some(id * 3 + s);
        g.globalAlpha = clamp(1.15 - z / 34) * clamp((z - 0.7) * 2);
        path([at(X, 1.5, z), at(X, 1.5 - h, z), at(X, 1.5 - h, z + 1.7), at(X, 1.5, z + 1.7)]);
        g.closePath();
        g.fillStyle = '#0b1020';
        g.fill();
        g.strokeStyle = tint(k, 0.95);
        g.lineWidth = Math.min(5, 7 / z) * u;
        g.lineCap = 'butt';
        g.stroke();
        g.lineWidth = Math.min(9, 8 / z) * u;
        for (var q = 0; q < 13; q++) {
          var y = 1.75 - h + q * 0.3;
          if (y > 1.3) break;
          var typed = clamp((t * 1.6 + 0.6 - q * 0.09 - some(id)) * 2);
          g.strokeStyle = q % 6 === 2 ? gold(0.95) : tint(k * 0.4 + 0.5, 0.85);
          path([at(X, y, z + 0.2), at(X, y, z + 0.2 + (some(id * 9 + q) * 1.2 + 0.25) * typed)]);
          g.stroke();
        }
      }
    g.globalAlpha = 1;
    // what flies past
    for (i = 0; i < 70; i++) {
      z = ((((some(i) * 20 - sp * 1.5) % 20) + 20) % 20) + 0.4;
      a = (some(i + 5) - 0.5) * 9;
      b = (some(i + 9) - 0.75) * 5;
      g.strokeStyle = i % 4 ? tint(some(i), 0.9 * rise) : gold(0.9 * rise);
      g.lineWidth = Math.min(4, 3 / z) * u;
      path([at(a, b, z), at(a, b, z + 0.5 + 2 * rush)]);
      g.stroke();
    }
    var there = 1 - smooth(0, 0.3, x);
    mark(g, cx, H * 0.36, 0.85 * small * (1 + 0.03 * Math.exp(((t % 0.62) / 0.62) * -5)), t, there);
    word(g, W, H * 0.66, 34 * small, t - 0.85, there);
  }

  function frame(t, x) {
    var W = Math.max(1, Math.round(width * sharp)), H = Math.max(1, Math.round(height * sharp));
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = art.width = W;
      canvas.height = art.height = H;
      glow.forEach(function (it) {
        it.el.width = Math.max(1, W / it.d);
        it.el.height = Math.max(1, H / it.d);
      });
    }
    var g = art.getContext('2d');
    g.clearRect(0, 0, W, H);
    scene(g, W, H, t, x);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.fillStyle = '#07080f';
    c.fillRect(0, 0, W, H);
    c.drawImage(art, 0, 0);
    // The light spills over: the same picture smaller and smaller, laid over itself.
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = 0.5;
    var from = art;
    glow.forEach(function (it) {
      var small = it.el.getContext('2d');
      small.globalCompositeOperation = 'copy';
      small.drawImage(from, 0, 0, it.el.width, it.el.height);
      c.drawImage(it.el, 0, 0, W, H);
      from = it.el;
    });
  }

  // A computer that does not keep up gets a smaller picture, twice; one that still does not, a still one.
  function pace(now) {
    var took = now - last;
    last = now;
    if (took > 400 || leaving) return;
    slow += took;
    if (++seen < 12) return;
    if (slow / seen > 26) {
      if (sharp > 0.5) sharp *= 0.7;
      else if (slow / seen > 60) still = true;
    }
    slow = seen = 0;
  }

  function tick() {
    if (over) return;
    var now = performance.now();
    // (A graphics card just woken takes its time over the first pictures: the beginning waits for it instead of being skipped.)
    if (last && now - zero < 2500 && now - last > 50) zero += now - last - 50;
    pace(now);
    if (still) return frame(2.2, 0);
    var x = leaving ? clamp((now - leaving) / o.out) : 0;
    frame((now - zero) / 1000, x);
    if (x < 1) later(tick);
  }
  tick();

  return function (say) {
    if (say.width) {
      width = say.width;
      height = say.height;
      if (still) frame(2.2, 0);
    }
    if (say.still) still = true;
    if (say.leave) leaving = performance.now();
    if (say.over) over = true;
  };
}

// Begins it in the box of the start: `from`, when it began (Date.now()); `out`, how long the way out takes.
function orchShow(box, from, out) {
  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  box.insertBefore(canvas, box.firstChild);
  var size = function () {
    // No sharper than 1.5, and no more than a big screen's points: past that nobody sees it, and the graphics card does.
    var w = innerWidth || 1, h = innerHeight || 1;
    var by = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2600000 / (w * h)));
    return { width: w * by, height: h * by };
  };
  var o = size(), tell;
  o.from = from;
  o.out = out;
  o.still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (o.still) box.dataset.still = '';
  try {
    var code = orchDraw + ';var tell;onmessage=function(e){if(tell)return tell(e.data);tell=orchDraw(e.data.canvas,e.data,self.requestAnimationFrame?function(f){requestAnimationFrame(f)}:function(f){setTimeout(f,16)})}';
    var url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    var worker = new Worker(url);
    new OffscreenCanvas(1, 1).getContext('2d').globalAlpha = 1;
    o.canvas = canvas.transferControlToOffscreen();
    worker.postMessage(o, [o.canvas]);
    tell = function (say) {
      worker.postMessage(say);
      if (say.over) worker.terminate(), URL.revokeObjectURL(url);
    };
  } catch (e) {
    // (A browser that cannot draw in a worker: on the page itself.)
    if (worker) worker.terminate();
    tell = orchDraw(canvas, o, function (f) { requestAnimationFrame(f); });
  }
  addEventListener('resize', function () { tell(size()); });
  addEventListener('orch:start', function (e) { tell(e.detail); });
}
