/**
 * External Rent's door (`docs/EMBED.md`): a website's chat, and the API behind it — public, by the site's key.
 *
 * Nobody signs in. A visitor is an id the office gives the browser the first time it opens the chat (a token signed by
 * the office and bound to the site's key: a new key ends every visitor of the old one). Everything is counted — new
 * visitors per address, messages per visitor and per site — and a visitor reaches only their own conversation.
 *
 *   GET   /embed.js                       the loader a site puts in its page (a static file of the UI: `public/embed.js`)
 *   GET   /embed/:key                     the chat itself, the page the loader puts in a frame; only the site's own
 *                                         websites may frame it (`frame-ancestors`)
 *   GET   /embed/v1/:key/config           how the chat looks and who answers
 *   POST  /embed/v1/:key/visitors         a new visitor → their token
 *   GET   /embed/v1/:key/chat?after=…     (Bearer visitor token) their conversation, and what the employee is doing
 *   POST  /embed/v1/:key/chat             (Bearer visitor token) { text } → their line
 *   PATCH /embed/v1/:key/visitor          (Bearer visitor token) { name } — the name they give
 *
 * A page of an allowed website may call the API itself (CORS for those origins), to build a chat of its own; a request
 * with no `Origin` (a site's own server) is answered too — the key is public, and the counting is what limits it.
 */
import crypto from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { RentClient, RentLine, RentVisitor } from '@orchestrator/contracts';
import { EngineError, SITE_LIMITS, frameAncestors, isSiteKey, originAllowed, type Engine } from '@orchestrator/orchestration';

export interface EmbedDoorDeps {
  engine: Engine;
  /** Where a request comes from (for counting new visitors). */
  addressOf: (req: FastifyRequest) => string;
  /** The UI's page (with `<base href="/">`), or null when the UI is not built here. */
  page: () => string | null;
}

const SECRET_KV = 'rent.embed.secret';

export class EmbedDoor {
  private deps: EmbedDoorDeps;
  private secret: Buffer;

  constructor(deps: EmbedDoorDeps) {
    this.deps = deps;
    const store = deps.engine.core.store;
    let hex = store.kvGet<string | null>(SECRET_KV, null);
    if (!hex) {
      hex = crypto.randomBytes(32).toString('hex');
      store.kvSet(SECRET_KV, hex);
    }
    this.secret = Buffer.from(hex, 'hex');
  }

  private get engine() {
    return this.deps.engine;
  }

  /** A visitor's token: their id, signed for this site and its key of now. */
  tokenFor(client: RentClient, visitorId: string): string {
    return `ov1.${visitorId}.${this.sign(client, visitorId)}`;
  }

  private sign(client: RentClient, visitorId: string): string {
    return crypto.createHmac('sha256', this.secret).update(`${client.id}.${visitorId}.${client.site!.key}`).digest('base64url').slice(0, 32);
  }

  /** The visitor a token is, on this site — or null (another site's, an old key's, made up). */
  visitorOf(client: RentClient, token: string | null): RentVisitor | null {
    const m = token ? /^ov1\.([A-Za-z0-9]{8,32})\.([A-Za-z0-9_-]{32})$/.exec(token) : null;
    if (!m) return null;
    const want = Buffer.from(this.sign(client, m[1]!));
    const got = Buffer.from(m[2]!);
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    return this.engine.rent.visitor(client.id, m[1]!);
  }

  /** The website of the key in the address, if it is up. */
  private siteOf(req: FastifyRequest): RentClient | null {
    const key = String((req.params as Record<string, string>).key ?? '');
    return isSiteKey(key) ? this.engine.rent.bySiteKey(key) : null;
  }

  /**
   * Who may call: the chat's own page (the office's address — no `Origin`, or the office's own), a page of one of the
   * site's websites, or a server (no `Origin`). The answer carries CORS for an allowed website.
   */
  private allowed(req: FastifyRequest, reply: FastifyReply, client: RentClient): boolean {
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : null;
    if (!origin) return true;
    let own = false;
    try {
      own = new URL(origin).host === req.headers.host;
    } catch {
      own = false;
    }
    if (own) return true;
    if (!originAllowed(client.site!, origin)) return false;
    void reply.header('access-control-allow-origin', origin).header('vary', 'Origin').header('access-control-allow-headers', 'authorization, content-type').header('access-control-allow-methods', 'GET, POST, PATCH, OPTIONS').header('access-control-max-age', '600');
    return true;
  }

  /** A line as a visitor is shown it: who said it, what, when — and how far theirs got. */
  private shown(lines: RentLine[]) {
    return lines.map((l) => ({ id: l.id, from: l.from === 'client' ? 'visitor' : l.from, text: l.text, ts: l.ts, ...(l.messageId ? { delivery: this.engine.core.messages.get(l.messageId)?.delivery.status ?? 'confirmed' } : {}) }));
  }

  register(app: FastifyInstance): void {
    const engine = this.engine;
    const nope = (reply: FastifyReply, status: number, error: string) => reply.code(status).header('cache-control', 'no-store').send({ error });

    // The chat's page: the UI's own, framed only by the site's websites (and the office itself, for the owner's preview).
    app.get('/embed/:key', async (req, reply) => {
      const client = this.siteOf(req);
      const html = this.deps.page();
      void reply.header('cache-control', 'no-store');
      if (!client) return reply.code(404).header('content-security-policy', "frame-ancestors 'self' https: http:").header('x-orch-embed', '1').type('text/html; charset=utf-8').send('<!doctype html><meta charset="utf-8"><title>Chat</title><body style="font:14px system-ui;color:#8a93a6;display:grid;place-items:center;height:100vh;margin:0">This chat is not available.</body>');
      void reply.header('content-security-policy', frameAncestors(client.site!)).header('x-orch-embed', '1');
      if (!html) return reply.type('text/plain').send('The chat is not built on this server.');
      return reply.type('text/html; charset=utf-8').send(html);
    });

    app.register(
      async (api) => {
        // Every call names a website by its key; one that is down or unknown is "not available".
        api.addHook('preHandler', async (req, reply) => {
          const client = this.siteOf(req);
          if (!client) return nope(reply, 404, 'This chat is not available.');
          if (!this.allowed(req, reply, client)) return nope(reply, 403, 'This website may not show this chat.');
          (req as unknown as { site: RentClient }).site = client;
          void reply.header('cache-control', 'no-store');
        });
        const siteOf = (req: FastifyRequest) => (req as unknown as { site: RentClient }).site;
        const visitorOf = (req: FastifyRequest): RentVisitor => {
          const h = req.headers.authorization;
          const v = this.visitorOf(siteOf(req), h?.startsWith('Bearer ') ? h.slice(7).trim() : null);
          if (!v) throw new EngineError('Start the chat again.', 401);
          return v;
        };

        api.options('/:key/*', async (_req, reply) => reply.code(204).send());

        api.get('/:key/config', async (req) => engine.rent.siteView(siteOf(req)));

        api.post('/:key/visitors', { bodyLimit: 4096 }, async (req) => {
          const client = siteOf(req);
          const b = (req.body ?? {}) as Record<string, unknown>;
          const ip = this.deps.addressOf(req);
          if (!engine.rent.counts.take(`nv:${client.id}:${ip}`, SITE_LIMITS.newVisitorsPerHour, 3600_000)) throw new EngineError('Too many new chats from here. Please try again later.', 429);
          // (The website they came from: the page the loader says — the chat's own frame calls from the office's address.)
          const page = typeof b.page === 'string' ? b.page : null;
          let origin: string | null = null;
          try {
            origin = page ? new URL(page).origin : null;
          } catch {
            origin = null;
          }
          origin ??= typeof req.headers.origin === 'string' ? req.headers.origin : null;
          const v = engine.rent.addVisitor(client.id, { origin, page, name: b.name });
          return { token: this.tokenFor(client, v.id), visitor: { id: v.id, name: v.name } };
        });

        api.get('/:key/chat', async (req) => {
          const client = siteOf(req);
          const v = visitorOf(req);
          engine.rent.touchVisitor(client.id, v.id, { page: typeof (req.query as Record<string, string>).page === 'string' ? (req.query as Record<string, string>).page : null });
          const after = String((req.query as Record<string, string>).after ?? '');
          const all = engine.rent.visitLines(client.id, v.id);
          const seen = after ? all.findIndex((l) => l.id === after) : -1;
          const from = seen >= 0 ? seen + 1 : Math.max(0, all.length - 200);
          const pending = all.filter((l) => l.from === 'client' && l.messageId).slice(-6);
          return { agent: engine.rent.siteView(client).agent, live: engine.rent.visitLiveOf(client, v.id), paused: !!client.site?.paused, visitor: { id: v.id, name: v.name }, lines: this.shown(all.slice(from)), pending: this.shown(pending), whole: seen < 0 };
        });

        api.post('/:key/chat', { bodyLimit: 16 * 1024 }, async (req) => {
          const client = siteOf(req);
          const v = visitorOf(req);
          const line = await engine.rent.visit(client.id, v.id, ((req.body ?? {}) as Record<string, unknown>).text);
          return this.shown([line])[0];
        });

        api.patch('/:key/visitor', { bodyLimit: 2048 }, async (req) => {
          const client = siteOf(req);
          const v = visitorOf(req);
          const next = engine.rent.touchVisitor(client.id, v.id, { name: ((req.body ?? {}) as Record<string, unknown>).name ?? null });
          return { visitor: { id: v.id, name: next?.name ?? null } };
        });
      },
      { prefix: '/embed/v1' },
    );
  }

  // ───────────── the owner's side (under /api, owners only) ─────────────

  ownerRoutes(api: FastifyInstance, actorOf: (req: FastifyRequest) => string, memberOf: (req: FastifyRequest) => string, view: (c: RentClient) => unknown): void {
    const engine = this.engine;
    const body = (req: FastifyRequest) => (req.body ?? {}) as Record<string, unknown>;
    const param = (req: FastifyRequest, k: string) => String((req.params as Record<string, string>)[k] ?? '');
    const site = (req: FastifyRequest) => {
      const c = engine.rent.get(param(req, 'id'));
      if (!c?.site) throw new EngineError('unknown website', 404);
      return c;
    };
    api.post('/rent/sites', async (req) => view(engine.rent.createSite(body(req), actorOf(req), memberOf(req))));
    api.patch('/rent/sites/:id', async (req) => view(engine.rent.updateSite(site(req).id, body(req), actorOf(req))));
    api.post('/rent/sites/:id/key', async (req) => view(engine.rent.newSiteKey(site(req).id, actorOf(req))));
    // Who came, newest first; and what one of them and the employee said.
    api.get('/rent/sites/:id/visitors', async (req) => {
      const c = site(req);
      return { visitors: engine.rent.visitors(c.id).slice().sort((a, b) => ((a.lastLineAt ?? a.lastSeenAt) < (b.lastLineAt ?? b.lastSeenAt) ? 1 : -1)) };
    });
    api.get('/rent/sites/:id/visitors/:vid', async (req) => {
      const c = site(req);
      const v = engine.rent.visitor(c.id, param(req, 'vid'));
      if (!v) throw new EngineError('unknown visitor', 404);
      const e = engine.rent.siteEmployee(c);
      // `answering`: the employee's turn in hand is this visitor's (the owner's window shows it as it goes).
      return { visitor: v, lines: engine.rent.visitLines(c.id, v.id), answering: !!e && engine.rent.answering(e.id, c.id, v.id), employeeId: e?.id ?? null };
    });
  }
}
