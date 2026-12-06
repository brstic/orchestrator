/*!
 * Orchestrator — a website's chat with an AI employee (External Rent, docs/EMBED.md).
 *
 *   <script src="https://<the office>/embed.js" data-key="orch_pk_…" async></script>
 *
 * A round button in the corner opens the chat. Or in a place of the page:
 *
 *   <div id="help"></div>
 *   <script src="https://<the office>/embed.js" data-key="orch_pk_…" data-mode="inline" data-target="#help" async></script>
 *
 * From the page's own script:  OrchestratorChat.mount({ key, mode, target, open, name, height })  → a chat with
 * open() close() toggle() send(text) setName(name) on(event, fn) off(event, fn) destroy();  events: ready open close
 * message unread.  When the loader is ready it says so: window "orchestrator-chat:ready" (detail: the chat).
 *
 * The chat itself is a page of the office in a frame; this file only places it, keeps the visitor's token in this
 * site's storage, and passes words between the page and the frame (postMessage, the office's origin only).
 */
(function () {
  'use strict';
  var w = window;
  var d = document;
  if (w.OrchestratorChat && w.OrchestratorChat.__orch) return w.OrchestratorChat.__scan && w.OrchestratorChat.__scan();

  var me =
    d.currentScript ||
    (function () {
      var all = d.querySelectorAll('script[src*="/embed.js"]');
      return all[all.length - 1] || null;
    })();
  var base = me && me.src ? new URL(me.src, location.href).origin : location.origin;
  var Z = 2147483000;
  var chats = [];
  var n = 0;

  function ink(hex) {
    var m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return '#ffffff';
    var v = parseInt(m[1], 16);
    function lin(c) {
      var s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    }
    var L = 0.2126 * lin((v >> 16) & 255) + 0.7152 * lin((v >> 8) & 255) + 0.0722 * lin(v & 255);
    var white = 1.05 / (L + 0.05);
    return white >= 4 || white >= (L + 0.05) / 0.05 ? '#ffffff' : '#0b0d12';
  }
  function store(key) {
    return 'orch-chat:' + key;
  }
  function read(key) {
    try {
      return localStorage.getItem(store(key));
    } catch (e) {
      return null;
    }
  }
  function write(key, v) {
    try {
      if (v) localStorage.setItem(store(key), v);
      else localStorage.removeItem(store(key));
    } catch (e) {
      /* nothing kept: the visitor starts anew next time */
    }
  }
  function el(tag, attrs, parent) {
    var e = d.createElement(tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }

  var ICON_CHAT = '<svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path fill="currentColor" d="M12 3C6.9 3 3 6.5 3 10.8c0 2.3 1.1 4.3 2.9 5.7-.1 1.3-.6 2.6-1.6 3.6-.2.2 0 .6.3.6 1.9-.1 3.6-.8 4.8-1.8.8.2 1.7.3 2.6.3 5.1 0 9-3.5 9-7.9S17.1 3 12 3z"/></svg>';
  var ICON_X = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  var CSS =
    ':host{all:initial}' +
    '.l{position:fixed;bottom:20px;z-index:' + Z + ';display:flex;align-items:center;gap:10px;font:600 14px/1.2 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}' +
    '.l.r{right:20px;flex-direction:row-reverse}.l.lt{left:20px}' +
    '.b{position:relative;width:58px;height:58px;border:0;border-radius:50%;cursor:pointer;display:grid;place-items:center;background:var(--a);color:var(--i);box-shadow:0 6px 20px rgba(0,0,0,.22),0 2px 6px rgba(0,0,0,.12);transition:transform .15s ease,box-shadow .15s ease}' +
    '.b:hover{transform:translateY(-1px);box-shadow:0 10px 26px rgba(0,0,0,.26),0 2px 6px rgba(0,0,0,.12)}.b:active{transform:scale(.96)}' +
    '.b:focus-visible{outline:3px solid var(--a);outline-offset:3px}' +
    '.b .ic{display:grid;place-items:center}' +
    '.t{padding:10px 14px;border-radius:999px;background:#fff;color:#141821;box-shadow:0 4px 16px rgba(0,0,0,.14);cursor:pointer;border:0;font:inherit;white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}' +
    '.u[hidden]{display:none}.u{position:absolute;top:-3px;right:-3px;box-sizing:border-box;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#e5484d;color:#fff;font:700 11.5px/20px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #fff}' +
    '.p{position:fixed;bottom:92px;z-index:' + Z + ';width:384px;height:min(640px,calc(100vh - 116px));border-radius:18px;overflow:hidden;background:transparent;box-shadow:0 18px 50px rgba(0,0,0,.24),0 3px 10px rgba(0,0,0,.1);opacity:0;transform:translateY(10px) scale(.985);transform-origin:bottom right;visibility:hidden;transition:opacity .18s ease,transform .18s ease,visibility 0s linear .18s}' +
    '.p.r{right:20px}.p.lt{left:20px;transform-origin:bottom left}' +
    '.p.o{opacity:1;transform:none;visibility:visible;transition:opacity .18s ease,transform .18s ease,visibility 0s}' +
    '.p iframe{width:100%;height:100%;border:0;display:block;background:transparent}' +
    '@media (max-width:520px){.p{inset:0;width:100%;height:100%;border-radius:0;bottom:0}.p.r,.p.lt{right:0;left:0}.l.open{display:none}.t{display:none}}' +
    '@media (prefers-reduced-motion:reduce){.p,.p.o,.b{transition:none}}';

  function Chat(opts) {
    var self = this;
    this.id = ++n;
    this.key = String(opts.key || '');
    this.mode = opts.mode === 'inline' ? 'inline' : 'bubble';
    this.name = opts.name || null;
    this.isOpen = !!opts.open || this.mode === 'inline';
    this.listeners = {};
    this.queue = [];
    this.ready = false;
    this.frame = null;
    this.config = null;
    this.unread = 0;
    this.gone = false;
    this.onMessage = function (e) {
      self.heard(e);
    };
    w.addEventListener('message', this.onMessage);
    if (!/^orch_pk_[A-Za-z0-9_-]{16,64}$/.test(this.key)) {
      warn('the key is missing or not a key of the office: data-key="orch_pk_…"');
      return;
    }
    if (this.mode === 'inline') {
      var target = typeof opts.target === 'string' ? d.querySelector(opts.target) : opts.target;
      if (!target) {
        warn('nothing on the page matches the target ' + String(opts.target));
        return;
      }
      this.host = target;
      this.makeFrame(target, opts.height || target.getAttribute('data-height') || '560px');
      this.load();
      return;
    }
    this.load(function () {
      self.drawLauncher();
      if (self.isOpen) self.open();
    });
  }

  Chat.prototype.load = function (then) {
    var self = this;
    fetch(base + '/embed/v1/' + encodeURIComponent(this.key) + '/config', { credentials: 'omit' })
      .then(function (r) {
        return r.json().then(function (j) {
          if (!r.ok) throw new Error(j && j.error ? j.error : 'HTTP ' + r.status);
          return j;
        });
      })
      .then(function (c) {
        if (self.gone) return;
        self.config = c;
        if (then) then();
      })
      .catch(function (e) {
        warn('the chat is not shown here: ' + e.message);
      });
  };

  Chat.prototype.drawLauncher = function () {
    var self = this;
    var c = this.config;
    var side = c.position === 'left' ? 'lt' : 'r';
    var holder = el('div', { 'data-orchestrator-chat': this.key });
    d.body.appendChild(holder);
    var root = holder.attachShadow ? holder.attachShadow({ mode: 'open' }) : holder;
    var style = d.createElement('style');
    style.textContent = CSS;
    root.appendChild(style);
    this.holder = holder;
    this.root = root;
    var wrap = el('div', { class: 'l ' + side }, root);
    wrap.style.setProperty('--a', c.color);
    wrap.style.setProperty('--i', ink(c.color));
    var btn = el('button', { class: 'b', type: 'button', 'aria-label': c.title || 'Chat', 'aria-expanded': 'false' }, wrap);
    var icon = el('span', { class: 'ic' }, btn);
    icon.innerHTML = ICON_CHAT;
    var badge = el('span', { class: 'u', hidden: '' }, btn);
    var label = null;
    if (c.launcher) {
      label = el('button', { class: 't', type: 'button' }, wrap);
      label.textContent = c.launcher;
      label.onclick = function () {
        self.open();
      };
    }
    btn.onclick = function () {
      self.toggle();
    };
    var panel = el('div', { class: 'p ' + side, role: 'dialog', 'aria-label': c.title || 'Chat' }, root);
    this.parts = { wrap: wrap, btn: btn, icon: icon, badge: badge, label: label, panel: panel };
    d.addEventListener('keydown', (this.onKey = function (e) {
      if (e.key === 'Escape' && self.isOpen) self.close();
    }));
  };

  Chat.prototype.makeFrame = function (parent, height) {
    var f = d.createElement('iframe');
    f.src = base + '/embed/' + encodeURIComponent(this.key);
    f.title = 'Chat';
    f.setAttribute('allow', 'clipboard-write');
    if (this.mode === 'inline') {
      f.style.cssText = 'width:100%;height:' + (/^\d+$/.test(String(height)) ? height + 'px' : height) + ';border:0;border-radius:16px;display:block;background:transparent;color-scheme:normal;box-shadow:0 0 0 1px rgba(20,24,33,.08),0 10px 30px rgba(20,24,33,.08)';
    }
    parent.appendChild(f);
    this.frame = f;
    return f;
  };

  Chat.prototype.heard = function (e) {
    if (!this.frame || e.source !== this.frame.contentWindow || e.origin !== base) return;
    var m = e.data;
    if (!m || typeof m.orch !== 'string') return;
    if (m.orch === 'ready') {
      this.post({ orch: 'init', token: read(this.key), name: this.name, page: location.href, open: this.isOpen, mode: this.mode });
      this.ready = true;
      var q = this.queue.splice(0);
      for (var i = 0; i < q.length; i++) this.post(q[i]);
      this.emit('ready', this);
    } else if (m.orch === 'token') write(this.key, m.token);
    else if (m.orch === 'close') this.close();
    else if (m.orch === 'unread') this.setUnread(m.count || 0);
    else if (m.orch === 'message') this.emit('message', m.line);
    else if (m.orch === 'config' && this.parts) {
      this.parts.wrap.style.setProperty('--a', m.color);
      this.parts.wrap.style.setProperty('--i', ink(m.color));
    }
  };

  Chat.prototype.post = function (m) {
    // (Before the frame is up and has said it is ready, what is asked waits for it.)
    if (!this.frame || (!this.ready && m.orch !== 'init')) return void this.queue.push(m);
    this.frame.contentWindow.postMessage(m, base);
  };

  Chat.prototype.setUnread = function (count) {
    this.unread = count;
    if (this.parts) {
      this.parts.badge.textContent = count > 9 ? '9+' : String(count);
      if (count > 0 && !this.isOpen) this.parts.badge.removeAttribute('hidden');
      else this.parts.badge.setAttribute('hidden', '');
    }
    this.emit('unread', count);
  };

  Chat.prototype.open = function () {
    if (this.gone) return this;
    if (this.mode === 'inline') return this;
    if (!this.parts) {
      this.isOpen = true;
      return this;
    }
    if (!this.frame) this.makeFrame(this.parts.panel);
    this.isOpen = true;
    this.parts.panel.classList.add('o');
    this.parts.wrap.classList.add('open');
    this.parts.btn.setAttribute('aria-expanded', 'true');
    this.parts.icon.innerHTML = ICON_X;
    if (this.parts.label) this.parts.label.style.display = 'none';
    this.setUnread(0);
    this.post({ orch: 'open' });
    try {
      this.frame.focus();
    } catch (e) {
      /* focus stays where it is */
    }
    this.emit('open');
    return this;
  };

  Chat.prototype.close = function () {
    if (this.mode === 'inline' || !this.parts || !this.isOpen) return this;
    this.isOpen = false;
    this.parts.panel.classList.remove('o');
    this.parts.wrap.classList.remove('open');
    this.parts.btn.setAttribute('aria-expanded', 'false');
    this.parts.icon.innerHTML = ICON_CHAT;
    if (this.parts.label) this.parts.label.style.display = '';
    this.post({ orch: 'close' });
    this.emit('close');
    return this;
  };

  Chat.prototype.toggle = function () {
    return this.isOpen ? this.close() : this.open();
  };

  /** Sends words as the visitor (opens the chat first). */
  Chat.prototype.send = function (text) {
    if (!text) return this;
    this.open();
    this.post({ orch: 'send', text: String(text).slice(0, 2000) });
    return this;
  };

  /** The visitor's name, as the page knows it (signed in to the site): the employee is told it. */
  Chat.prototype.setName = function (name) {
    this.name = name ? String(name).slice(0, 40) : null;
    this.post({ orch: 'name', name: this.name });
    return this;
  };

  Chat.prototype.on = function (event, fn) {
    (this.listeners[event] = this.listeners[event] || []).push(fn);
    if (event === 'ready' && this.ready) fn(this);
    return this;
  };

  Chat.prototype.off = function (event, fn) {
    this.listeners[event] = (this.listeners[event] || []).filter(function (f) {
      return f !== fn;
    });
    return this;
  };

  Chat.prototype.emit = function (event, data) {
    var list = (this.listeners[event] || []).slice();
    for (var i = 0; i < list.length; i++) {
      try {
        list[i](data);
      } catch (e) {
        setTimeout(function () {
          throw e;
        });
      }
    }
  };

  Chat.prototype.destroy = function () {
    this.gone = true;
    w.removeEventListener('message', this.onMessage);
    if (this.onKey) d.removeEventListener('keydown', this.onKey);
    if (this.holder && this.holder.parentNode) this.holder.parentNode.removeChild(this.holder);
    if (this.mode === 'inline' && this.frame && this.frame.parentNode) this.frame.parentNode.removeChild(this.frame);
    chats = chats.filter(function (c) {
      return c !== this;
    }, this);
  };

  function warn(msg) {
    if (w.console && console.warn) console.warn('[Orchestrator chat] ' + msg);
  }

  function mount(opts) {
    var chat = new Chat(opts || {});
    chats.push(chat);
    return chat;
  }

  /** Every <script data-key> of this loader on the page that has no chat yet gets one. */
  function scan() {
    var tags = d.querySelectorAll('script[data-key][src*="/embed.js"]');
    for (var i = 0; i < tags.length; i++) {
      var s = tags[i];
      if (s.getAttribute('data-orch-mounted')) continue;
      s.setAttribute('data-orch-mounted', '1');
      var chat = mount({ key: s.getAttribute('data-key'), mode: s.getAttribute('data-mode') || 'bubble', target: s.getAttribute('data-target'), open: s.getAttribute('data-open') === 'true', name: s.getAttribute('data-name'), height: s.getAttribute('data-height') });
      try {
        w.dispatchEvent(new CustomEvent('orchestrator-chat:ready', { detail: chat }));
      } catch (e) {
        /* an old browser: OrchestratorChat.get(key) still finds it */
      }
    }
  }

  w.OrchestratorChat = {
    __orch: true,
    __scan: scan,
    mount: mount,
    get: function (key) {
      for (var i = 0; i < chats.length; i++) if (!key || chats[i].key === key) return chats[i];
      return null;
    },
    all: function () {
      return chats.slice();
    },
  };

  if (d.readyState === 'loading') d.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
