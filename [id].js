// api/pgn/[id].js — Vercel serverless function
// Proxies Lichess masters PGN endpoint, keeping the token server-side

const TOKEN   = process.env.LICHESS_TOKEN || '';
const HEADERS = TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {};

// Simple PGN cache — game PGNs never change, so TTL is long
const CACHE = new Map();

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET')    return res.status(405).json({ error: 'Method not allowed' });

  const { id } = req.query;

  if (!id || !/^[a-zA-Z0-9]{8}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid game ID' });
  }

  if (CACHE.has(id)) {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Cache', 'HIT');
    return res.status(200).send(CACHE.get(id));
  }

  try {
    const r = await fetch(
      `https://explorer.lichess.ovh/masters/pgn/${id}`,
      { headers: HEADERS }
    );

    if (r.status === 404) return res.status(404).json({ error: 'Game not found' });
    if (r.status === 429) return res.status(429).json({ error: 'Rate limited — try again in a moment' });
    if (!r.ok)            return res.status(r.status).json({ error: `Lichess returned ${r.status}` });

    const pgn = await r.text();

    if (!pgn.trim().startsWith('[')) {
      return res.status(502).json({ error: 'Unexpected response from Lichess' });
    }

    CACHE.set(id, pgn);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Cache', 'MISS');
    res.status(200).send(pgn);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}
