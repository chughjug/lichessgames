// api/search.js — Vercel serverless function
// Set LICHESS_TOKEN in Vercel dashboard → Project Settings → Environment Variables

const TOKEN   = process.env.LICHESS_TOKEN || '';
const HEADERS = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};

// In-memory cache — persists across warm invocations of the same function instance
const CACHE = new Map();
const CACHE_TTL = 1000 * 60 * 10; // 10 minutes

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function num(v)    { const n = parseInt(v); return isNaN(n) ? null : n; }
function resultStr(winner) {
  return winner === 'white' ? '1-0' : winner === 'black' ? '0-1' : '1/2-1/2';
}
function inRange(val, lo, hi) {
  if (!val) return true;
  if (lo && val < lo) return false;
  if (hi && val > hi) return false;
  return true;
}

async function lichessQuery(movesCsv, since, until) {
  const p = new URLSearchParams({ topGames: 15, recentGames: 15, moves: 12 });
  if (movesCsv) p.set('play',  movesCsv);
  if (since)    p.set('since', since);
  if (until)    p.set('until', until);

  const r = await fetch(`https://explorer.lichess.ovh/masters?${p}`, { headers: HEADERS });
  if (r.status === 429) { await sleep(5000); return lichessQuery(movesCsv, since, until); }
  if (!r.ok) throw new Error(`Lichess ${r.status}`);
  return r.json();
}

function passes(game, cfg) {
  const we  = game.white?.rating || 0,  wn = game.white?.name || '';
  const be  = game.black?.rating || 0,  bn = game.black?.name || '';
  const res = resultStr(game.winner);

  if (cfg.excludeDraws && res === '1/2-1/2')    return false;
  if (cfg.result && res !== cfg.result)          return false;
  if (cfg.speed  && (game.speed||'') !== cfg.speed) return false;

  if (!inRange(we, cfg.minElo, cfg.maxElo))      return false;
  if (!inRange(be, cfg.minElo, cfg.maxElo))      return false;
  if (!inRange(we, cfg.whiteMinElo, cfg.whiteMaxElo)) return false;
  if (!inRange(be, cfg.blackMinElo, cfg.blackMaxElo)) return false;

  const avg = (we + be) / 2;
  if (cfg.minAvgElo && avg < cfg.minAvgElo)      return false;
  if (cfg.maxEloDiff && Math.abs(we - be) > cfg.maxEloDiff) return false;

  // Month precision
  const mo = game.month || '';
  if (mo.length === 7) {
    const yr = parseInt(mo), m = parseInt(mo.slice(5));
    if (cfg.sinceYear && cfg.sinceMonth && yr * 12 + m < cfg.sinceYear * 12 + cfg.sinceMonth) return false;
    if (cfg.untilYear && cfg.untilMonth && yr * 12 + m > cfg.untilYear * 12 + cfg.untilMonth) return false;
  }

  // Player
  if (cfg.player) {
    const pf = cfg.player.toLowerCase();
    const inW = wn.toLowerCase().includes(pf);
    const inB = bn.toLowerCase().includes(pf);
    if (cfg.playerColor === 'white'  && !inW)        return false;
    if (cfg.playerColor === 'black'  && !inB)        return false;
    if (cfg.playerColor === 'either' && !inW && !inB) return false;
    const pElo = inW ? we : be;
    if (!inRange(pElo, cfg.playerMinElo, cfg.playerMaxElo)) return false;
  }

  // Opponent
  if (cfg.opponent || cfg.opponentMinElo || cfg.opponentMaxElo) {
    let oppName, oppElo;
    if (cfg.player) {
      const inW = wn.toLowerCase().includes(cfg.player.toLowerCase());
      oppName = inW ? bn : wn;
      oppElo  = inW ? be : we;
    } else if (cfg.opponentColor === 'white') { oppName = wn; oppElo = we; }
      else if (cfg.opponentColor === 'black') { oppName = bn; oppElo = be; }
      else { oppName = wn + ' ' + bn; oppElo = Math.min(we, be); }

    if (cfg.opponent && !oppName.toLowerCase().includes(cfg.opponent.toLowerCase())) return false;
    if (!inRange(oppElo, cfg.opponentMinElo, cfg.opponentMaxElo)) return false;
  }

  return true;
}

async function bfs(cfg) {
  const queue   = [cfg.moves || ''];
  const visited = new Set();
  const seenIds = new Set();
  const results = [];
  const deadline = Date.now() + 8500; // hard stop at 8.5 s (under Vercel's 10 s hobby limit)

  while (queue.length && results.length < cfg.max && Date.now() < deadline) {
    const cur = queue.shift();
    if (visited.has(cur)) continue;
    visited.add(cur);

    let data;
    try   { data = await lichessQuery(cur, cfg.sinceYear, cfg.untilYear); }
    catch { continue; }

    const games = [...(data.topGames || []), ...(data.recentGames || [])];
    for (const g of games) {
      if (!g.id || seenIds.has(g.id)) continue;
      seenIds.add(g.id);
      if (!passes(g, cfg)) continue;
      results.push({
        id:     g.id,
        white:  g.white?.name  || '?', welo: g.white?.rating || '?',
        black:  g.black?.name  || '?', belo: g.black?.rating || '?',
        result: resultStr(g.winner),
        speed:  g.speed || '?',
        year:   g.year  || '?',
        month:  g.month || '',
      });
      if (results.length >= cfg.max) break;
    }

    const total = (data.white || 0) + (data.draws || 0) + (data.black || 0);
    for (const mv of (data.moves || [])) {
      const freq = (mv.white || 0) + (mv.draws || 0) + (mv.black || 0);
      if (total && freq / total < 0.01) continue;
      const child = cur ? `${cur},${mv.uci}` : mv.uci;
      if (!visited.has(child)) queue.push(child);
    }

    await sleep(300);
  }

  return results;
}

export default async function handler(req, res) {
  // CORS — allow the frontend origin
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET')    return res.status(405).json({ error: 'Method not allowed' });

  const q = req.query;
  const cfg = {
    moves:          q.moves          || '',
    sinceYear:      num(q.since),
    untilYear:      num(q.until),
    sinceMonth:     num(q.sinceMonth),
    untilMonth:     num(q.untilMonth),
    player:         q.player         || '',
    playerColor:    q.playerColor    || 'either',
    playerMinElo:   num(q.playerMinElo),
    playerMaxElo:   num(q.playerMaxElo),
    opponent:       q.opponent       || '',
    opponentColor:  q.opponentColor  || 'either',
    opponentMinElo: num(q.opponentMinElo),
    opponentMaxElo: num(q.opponentMaxElo),
    minElo:         num(q.minElo),
    maxElo:         num(q.maxElo),
    whiteMinElo:    num(q.whiteMinElo),
    whiteMaxElo:    num(q.whiteMaxElo),
    blackMinElo:    num(q.blackMinElo),
    blackMaxElo:    num(q.blackMaxElo),
    minAvgElo:      num(q.minAvgElo),
    maxEloDiff:     num(q.maxEloDiff),
    result:         q.result         || '',
    speed:          q.speed          || '',
    excludeDraws:   q.excludeDraws   === 'true',
    max:            num(q.max)       || 15,
  };

  // Cache check
  const key = JSON.stringify(cfg);
  const hit = CACHE.get(key);
  if (hit && Date.now() - hit.ts < CACHE_TTL) {
    return res.status(200).json(hit.data);
  }

  try {
    const results = await bfs(cfg);
    CACHE.set(key, { data: results, ts: Date.now() });
    res.status(200).json(results);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
