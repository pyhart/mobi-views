// Your main computer connects here (WebSocket) with the relay key.
export async function onRequest({ request, env }) {
  const k = new URL(request.url).searchParams.get('k') || '';
  return env.RELAY.fetch(new Request(`https://relay/pc?k=${encodeURIComponent(k)}`, request));
}
