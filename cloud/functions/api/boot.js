// Gives the database address to a computer that knows your Mobi Views ID and password.
// The address lives only in this project's secrets (MONGO_URI). It is never in the repo.
// Secrets: BOOT_ID, BOOT_SALT (hex), BOOT_HASH (hex, PBKDF2-SHA256, 100000 rounds), MONGO_URI.
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (h) => new Uint8Array((h.match(/../g) || []).map((x) => parseInt(x, 16)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function derive(password, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(saltHex), iterations: 100000 }, key, 256));
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function onRequestPost({ request, env }) {
  if (!env.MONGO_URI || !env.BOOT_ID || !env.BOOT_SALT || !env.BOOT_HASH) return reply(503, { error: 'Not set up yet. Run npm run cloud-setup on your main computer.' });
  let b = {};
  try { b = await request.json(); } catch {}
  const id = String(b.id || '').trim().toLowerCase();
  const password = String(b.password || '');
  const ok = id === String(env.BOOT_ID).toLowerCase() && same(await derive(password, env.BOOT_SALT), env.BOOT_HASH);
  if (!ok) { await sleep(1500); return reply(401, { error: 'Wrong ID or password.' }); }
  return reply(200, { mongoUri: env.MONGO_URI, relayKey: env.RELAY_KEY || '' });
}

export const onRequest = () => reply(405, { error: 'POST only.' });
