// Every /api call from the website is carried to your main computer through the relay.
export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const keep = ['cookie', 'content-type', 'accept', 'origin', 'user-agent', 'referer', 'x-requested-with'];
  const h = { host: url.host, 'x-forwarded-for': request.headers.get('cf-connecting-ip') || '' };
  for (const k of keep) { const v = request.headers.get(k); if (v) h[k] = v; }
  const headers = new Headers({
    'x-relay-key': env.RELAY_KEY || '',
    'x-relay-m': request.method,
    'x-relay-p': url.pathname + url.search,
    'x-relay-h': JSON.stringify(h)
  });
  const hasBody = !['GET', 'HEAD'].includes(request.method);
  const init = { method: 'POST', headers };
  if (hasBody) { init.body = request.body; init.duplex = 'half'; }
  const res = await env.RELAY.fetch(new Request('https://relay/http', init));
  const out = new Headers(res.headers);
  out.set('cache-control', 'no-store');
  return new Response(res.body, { status: res.status, headers: out });
}
