/**
 * Cookie-aware lifecycle smoke test for deployed/local Fut-Guess.
 * Usage: BASE_URL=https://your-app.vercel.app node tests/smoke.mjs
 */

const BASE = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const cookies = new Map();

async function req(path, init = {}) {
  const headers = { 'Content-Type': 'application/json', ...(init.headers || {}) };
  if (cookies.size) headers.Cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  const res = await fetch(`${BASE}${path}`, { ...init, headers, credentials: 'include' });
  for (const item of res.headers.getSetCookie?.() ?? []) {
    const first = item.split(';', 1)[0] ?? '';
    const index = first.indexOf('=');
    if (index > 0) {
      const name = first.slice(0, index);
      const value = first.slice(index + 1);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, json };
}

async function main() {
  console.log('Smoke test against', BASE);
  const health = await req('/api/health', { method: 'GET', headers: {} });
  console.log('health', health.status, health.json?.ok);
  if (health.status !== 200) throw new Error('Health check failed: ' + JSON.stringify(health.json));

  const create = await req('/api/rooms/create', {
    method: 'POST',
    body: JSON.stringify({ categoryId: 'premier-league', displayName: 'Smoke1', mode: 'online' }),
  });
  console.log('create room', create.status, create.json?.roomCode);
  if (create.status !== 200) throw new Error('Create room failed: ' + JSON.stringify(create.json));
  if (JSON.stringify(create.json).includes('guestToken')) throw new Error('Guest credential leaked in create response');
  const p1 = { roomCode: create.json.roomCode, playerId: create.json.playerId };
  const createCookieCount = cookies.size;
  if (!createCookieCount) throw new Error('Create did not set an HttpOnly guest cookie');

  const join = await req('/api/rooms/join', {
    method: 'POST',
    body: JSON.stringify({ roomCode: p1.roomCode, displayName: 'Smoke2' }),
  });
  if (join.status !== 200) throw new Error('Join failed: ' + JSON.stringify(join.json));
  if (JSON.stringify(join.json).includes('guestToken')) throw new Error('Guest credential leaked in join response');
  const p2 = { roomCode: join.json.roomCode, playerId: join.json.playerId };
  if (cookies.size < 2) throw new Error('Join did not set the second HttpOnly guest cookie');

  const state = await req('/api/rooms/state', { method: 'POST', body: JSON.stringify(p1) });
  console.log('state', state.status, state.json?.room?.status);
  if (state.status !== 200) throw new Error('State failed: ' + JSON.stringify(state.json));

  const start = await req('/api/rooms/start', { method: 'POST', body: JSON.stringify(p1) });
  console.log('start', start.status, start.json?.matchId);
  if (start.status !== 200) throw new Error('Start failed: ' + JSON.stringify(start.json));
  const match = start.json?.state?.match;
  console.log('match', match?.status, 'turn', match?.turnNumber);
  if (!match) throw new Error('Start did not return the updated match state');

  const active = match.currentPlayerId === p1.playerId ? p1 : p2;
  const submit = await req('/api/matches/submit', {
    method: 'POST',
    body: JSON.stringify({ ...active, matchId: match.id, turnNumber: match.turnNumber, answer: ' definitely wrong answer ' }),
  });
  console.log('submit', submit.status, submit.json?.result ?? submit.json?.code);
  if (submit.status !== 200) throw new Error('Submit failed: ' + JSON.stringify(submit.json));
  if (!submit.json?.state?.match) throw new Error('Submit did not return the updated match state');
  console.log('SMOKE OK');
}

main().catch((err) => {
  console.error('SMOKE FAILED', err);
  process.exit(1);
});
