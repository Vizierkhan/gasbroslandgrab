// Land Play password check and phone relay (Cloudflare Worker).
// Holds the Tracerfy key as a secret so it never appears in the public map.
// Answers only the map's own site, and only when the shared passcode is right.
//
// Secrets to set in Cloudflare (Settings > Variables and Secrets):
//   TRACERFY_KEY  your Tracerfy API key
//   PASSCODE      the password you and your brother type to open the map
// Optional plain variable:
//   TRACERFY_BASE defaults to https://tracerfy.com/v1/api (use https://mock.tracerfy.com/v1/api to test for free)

const ALLOWED_ORIGINS = ['https://vizierkhan.github.io'];

function cors(origin) {
  const ok = ALLOWED_ORIGINS.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Passcode',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin',
  };
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors(origin) },
  });
}

async function sameText(a, b) {
  const enc = new TextEncoder();
  const [x, y] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  const u = new Uint8Array(x), v = new Uint8Array(y);
  let diff = 0;
  for (let i = 0; i < u.length; i++) diff |= u[i] ^ v[i];
  return diff === 0;
}

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname === '/' && request.method === 'GET') {
      return json({ ok: true, ready: Boolean(env.TRACERFY_KEY && env.PASSCODE) }, 200, origin);
    }
    const isCheck = url.pathname === '/check', isLookup = url.pathname === '/lookup';
    if ((!isCheck && !isLookup) || request.method !== 'POST') return json({ error: 'Not found' }, 404, origin);
    if (!ALLOWED_ORIGINS.includes(origin)) return json({ error: 'This relay only answers the Land Play map.' }, 403, origin);
    if (!env.PASSCODE) return json({ error: 'The relay is not set up yet: the password is missing.' }, 503, origin);
    if (!(await sameText(request.headers.get('X-Passcode') || '', env.PASSCODE))) {
      await new Promise(res => setTimeout(res, 800)); // slows down guessing
      return json({ error: 'Wrong password.' }, 401, origin);
    }
    if (isCheck) return json({ ok: true }, 200, origin);
    if (!env.TRACERFY_KEY) return json({ error: 'Phone lookup is not set up yet: the Tracerfy key is missing.' }, 503, origin);

    let body;
    try { body = await request.json(); } catch { return json({ error: 'Bad request.' }, 400, origin); }
    const address = clip(body.address, 120), city = clip(body.city, 60), state = clip(body.state || 'GA', 2).toUpperCase(), zip = clip(body.zip, 10);
    const first_name = clip(body.first_name, 40), last_name = clip(body.last_name, 40);
    const byName = Boolean(first_name && last_name);
    if (!address || !city || !/^[A-Z]{2}$/.test(state)) return json({ error: 'Street address, city and state are needed.' }, 400, origin);

    const base = (env.TRACERFY_BASE || 'https://tracerfy.com/v1/api').replace(/\/+$/, '');
    let r, data;
    try {
      r = await fetch(base + '/trace/lookup/', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + env.TRACERFY_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ address, city, state, ...(zip ? { zip } : {}), ...(byName ? { first_name, last_name, find_owner: false } : { find_owner: true }) }),
      });
      data = await r.json().catch(() => ({}));
    } catch {
      return json({ error: 'Could not reach Tracerfy.' }, 502, origin);
    }
    if (!r.ok) {
      const msg = r.status === 401 || r.status === 403 ? 'Tracerfy did not accept the key.'
        : r.status === 402 ? 'Your Tracerfy credits have run out.'
        : r.status === 429 ? 'Too many lookups at once. Try again in a minute.'
        : 'Tracerfy answered with an error (' + r.status + ').';
      return json({ error: msg }, 502, origin);
    }

    // Send back only what the map shows.
    const persons = (Array.isArray(data.persons) ? data.persons : []).slice(0, 12).map(p => ({
      name: clip(p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' '), 80),
      owner: p.property_owner === true,
      deceased: p.deceased === true,
      litigator: p.litigator === true,
      age: clip(p.age, 4),
      mail: p.mailing_address && typeof p.mailing_address === 'object'
        ? [p.mailing_address.street, p.mailing_address.city, p.mailing_address.state, p.mailing_address.zip].map(v => clip(v, 80)).filter(Boolean).join(', ')
        : '',
      emails: (Array.isArray(p.emails) ? p.emails : []).slice(0, 3).map(e => clip(e && e.email, 120)).filter(Boolean),
      phones: (Array.isArray(p.phones) ? p.phones : []).slice(0, 6).map(ph => ({
        number: String(ph.number ?? '').replace(/\D/g, '').slice(0, 15),
        type: clip(ph.type, 20),
        dnc: ph.dnc === true,
        rank: Number(ph.rank) || 0,
      })).filter(ph => ph.number),
    }));
    return json({ hit: data.hit === true, credits: Number(data.credits_deducted) || 0, persons }, 200, origin);
  },
};
