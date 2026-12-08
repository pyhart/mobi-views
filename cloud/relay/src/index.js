// Relay: your main computer connects OUT to this worker over a WebSocket. The website at pages.dev
// passes every /api call here, and it is carried to your computer and the answer is carried back.
// Nothing is stored. Without the relay key nobody can use it.
import { DurableObject } from 'cloudflare:workers';

const b64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode(...u8.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export class Hub extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.pc = null; this.pending = new Map(); }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/pc') {
      if (this.pc) { try { this.pc.close(1000, 'replaced'); } catch {} }
      const pair = new WebSocketPair();
      const ws = pair[1];
      ws.accept();
      this.pc = ws;
      ws.addEventListener('message', (e) => this.onMessage(e.data));
      const gone = () => { if (this.pc === ws) this.pc = null; this.failAll('Your computer disconnected.'); };
      ws.addEventListener('close', gone);
      ws.addEventListener('error', gone);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }

    const pc = this.pc;
    if (!pc) return json(503, { error: 'Your computer is offline. Start the app there.' });
    const id = crypto.randomUUID();
    const h = (() => { try { return JSON.parse(request.headers.get('x-relay-h') || '{}'); } catch { return {}; } })();
    let ctrl;
    const stream = new ReadableStream({
      start: (c) => { ctrl = c; },
      cancel: () => { try { pc.send(JSON.stringify({ t: 'x', id })); } catch {} this.pending.delete(id); }
    });
    const meta = new Promise((resolve, reject) => this.pending.set(id, { ctrl, resolve, reject }));
    pc.send(JSON.stringify({ t: 'req', id, method: request.headers.get('x-relay-m') || 'GET', path: request.headers.get('x-relay-p') || '/', headers: h }));
    if (request.body) {
      const reader = request.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        for (let i = 0; i < value.length; i += 300000) pc.send(JSON.stringify({ t: 'rb', id, d: b64(value.subarray(i, i + 300000)) }));
      }
    }
    pc.send(JSON.stringify({ t: 're', id }));
    let m;
    try { m = await Promise.race([meta, new Promise((_, no) => setTimeout(() => no(new Error('Your computer took too long to answer.')), 60000))]); }
    catch (e) { this.pending.delete(id); return json(504, { error: e.message }); }
    const headers = new Headers();
    for (const [k, v] of m.headers) { if (!/^(transfer-encoding|connection|keep-alive|content-length|content-encoding)$/i.test(k)) headers.append(k, v); }
    return new Response(stream, { status: m.status, headers });
  }

  onMessage(data) {
    if (data === 'p') { try { this.pc && this.pc.send('q'); } catch {} return; }
    let m; try { m = JSON.parse(data); } catch { return; }
    const p = this.pending.get(m.id);
    if (!p) return;
    if (m.t === 'res') p.resolve({ status: m.status, headers: m.headers || [] });
    else if (m.t === 'b') { try { p.ctrl.enqueue(unb64(m.d)); } catch {} }
    else if (m.t === 'e') { try { p.ctrl.close(); } catch {} this.pending.delete(m.id); }
    else if (m.t === 'err') { p.reject(new Error(m.m || 'Failed')); try { p.ctrl.error(new Error(m.m)); } catch {} this.pending.delete(m.id); }
  }

  failAll(msg) {
    for (const [id, p] of this.pending) { p.reject(new Error(msg)); try { p.ctrl.error(new Error(msg)); } catch {} this.pending.delete(id); }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const hub = env.HUB.get(env.HUB.idFromName('hub'));
    const key = String(env.RELAY_KEY || '');
    if (url.pathname === '/pc') {
      if (!key || url.searchParams.get('k') !== key) return json(401, { error: 'No.' });
      if (request.headers.get('upgrade') !== 'websocket') return json(426, { error: 'WebSocket only.' });
      return hub.fetch(request);
    }
    if (url.pathname === '/http') {
      if (!key || request.headers.get('x-relay-key') !== key) return json(401, { error: 'No.' });
      return hub.fetch(request);
    }
    return json(404, { error: 'Not found.' });
  }
};
