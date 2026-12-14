'use strict';

/**
 * ORBIT — tools directory server.
 * No dependencies: static files + JSON API + Supabase Postgres store.
 * data/db.json stays as the offline fallback store.
 * Run with: npm start   (defaults to http://127.0.0.1:4173)
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;

require('./lib/env').load(path.join(ROOT, '.env'));
const sb = require('./lib/supabase');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

const PORT = Number.parseInt(process.env.PORT, 10) > 0 ? Number.parseInt(process.env.PORT, 10) : 4173;
const HOST = process.env.HOST || '127.0.0.1';
const ADMIN_KEY = process.env.ADMIN_KEY || 'orbit-admin';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

if (SUPABASE_URL && (SUPABASE_SERVICE_KEY || SUPABASE_ANON_KEY)) {
  sb.init({
    url: SUPABASE_URL,
    key: SUPABASE_SERVICE_KEY || SUPABASE_ANON_KEY,
    service: Boolean(SUPABASE_SERVICE_KEY)
  });
  if (!SUPABASE_SERVICE_KEY) console.warn('[orbit] no service role key: row level security will block writes');
}

const CATEGORIES = ['AI', 'Design', 'Dev', 'Productivity', 'Learning', 'Money', 'Audio', 'Video', 'Fun'];
const MAX_CATEGORY = 24;
const LIVE_WINDOW_MS = 45 * 1000;
const DAY = 24 * 60 * 60 * 1000;

/* ------------------------------------------------------------------ store */

const uid = () => crypto.randomUUID();
const now = () => Date.now();
const clampStr = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

let db = null;
let saveTimer = null;
let visitsTimer = null;
let categoryTimer = null;
let votesTimer = null;
let likesTimer = null;

/* -------------------------------------------------------------- categories */

function cleanCategory(value) {
  const raw = clampStr(value, 40)
    .replace(/[^\p{L}\p{N} &+.\-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return raw.slice(0, MAX_CATEGORY);
}

// Built-in categories first, then admin/user additions, then any category a tool already uses.
function knownCategories() {
  const custom = Array.isArray(db && db.meta && db.meta.categories) ? db.meta.categories : [];
  const used = db && Array.isArray(db.tools) ? db.tools.map((t) => t.category).filter(Boolean) : [];
  return [...new Set([...CATEGORIES, ...custom, ...used])];
}

// Keep an existing category's spelling; register a new one the first time it is used.
function resolveCategory(value) {
  const name = cleanCategory(value);
  if (!name) return 'Fun';
  const hit = knownCategories().find((c) => c.toLowerCase() === name.toLowerCase());
  if (hit) return hit;
  db.meta.categories = [...(db.meta.categories || []), name];
  persistCategories();
  return name;
}
let STORE = 'file'; // 'supabase' (primary) or 'file' (fallback)

function seedDatabase() {
  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  const t = now();
  const tools = seed.tools.map((tool) => ({
    id: uid(),
    name: tool.name,
    url: tool.url,
    description: tool.description,
    category: CATEGORIES.includes(tool.category) ? tool.category : 'Fun',
    tags: Array.isArray(tool.tags) ? tool.tags : [],
    clicks: Number(tool.clicks) || 0,
    weekClicks: Number(tool.weekClicks) || 0,
    saves: 0,
    upvotes: 0,
    weekStart: t - Math.round(Math.random() * 6) * DAY,
    featured: Boolean(tool.featured),
    source: 'curated',
    createdAt: t - Math.round((tool.daysAgo || 0) * DAY),
    approvedAt: t - Math.round((tool.daysAgo || 0) * DAY)
  }));
  return {
    meta: { createdAt: t, visits: 0, seededTools: tools.length, categories: [], upvotes: {}, likes: {} },
    tools,
    requests: [],
    sponsors: seed.sponsors.map((s) => ({
      id: uid(),
      name: s.name,
      url: s.url,
      tier: s.tier,
      since: t - Math.round((s.daysAgo || 0) * DAY)
    })),
    donations: seed.donations.map((d) => ({
      id: uid(),
      name: d.name,
      amount: Number(d.amount) || 0,
      message: d.message,
      createdAt: t - Math.round((d.daysAgo || 0) * DAY)
    })),
    visitors: []
  };
}

/* ------------------------------------------- Postgres rows <-> app objects */

const num = (v, fallback = 0) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? fallback : Number(v));

const toolToRow = (t) => ({
  id: t.id,
  name: t.name,
  url: t.url,
  description: t.description || '',
  category: t.category || 'Fun',
  tags: Array.isArray(t.tags) ? t.tags : [],
  clicks: num(t.clicks),
  week_clicks: num(t.weekClicks),
  week_start: num(t.weekStart),
      saves: num(t.saves),
  upvotes: num(t.upvotes),
  featured: Boolean(t.featured),
  source: t.source || 'curated',
  submitted_by: t.submittedBy || null,
  created_at: num(t.createdAt),
  approved_at: t.approvedAt ? num(t.approvedAt) : null
});

const rowToTool = (r) => ({
  id: r.id,
  name: r.name,
  url: r.url,
  description: r.description || '',
  category: r.category || 'Fun',
  tags: Array.isArray(r.tags) ? r.tags : [],
  clicks: num(r.clicks),
  weekClicks: num(r.week_clicks),
  weekStart: num(r.week_start),
  saves: num(r.saves),
  upvotes: num(r.upvotes),
  featured: Boolean(r.featured),
  source: r.source || 'curated',
  createdAt: num(r.created_at),
  approvedAt: r.approved_at ? num(r.approved_at) : null,
  ...(r.submitted_by ? { submittedBy: r.submitted_by } : {})
});

const requestToRow = (r) => ({
  id: r.id,
  name: r.name,
  url: r.url,
  description: r.description || '',
  category: r.category || 'Fun',
  submitted_by: r.submittedBy || null,
  email: r.email || null,
  visitor: r.visitor || null,
  status: r.status || 'pending',
  note: r.note || '',
  created_at: num(r.createdAt),
  reviewed_at: r.reviewedAt ? num(r.reviewedAt) : null
});

const rowToRequest = (r) => ({
  id: r.id,
  name: r.name,
  url: r.url,
  description: r.description || '',
  category: r.category || 'Fun',
  submittedBy: r.submitted_by || 'Anonymous',
  email: r.email || '',
  visitor: r.visitor || null,
  status: r.status || 'pending',
  note: r.note || '',
  createdAt: num(r.created_at),
  reviewedAt: r.reviewed_at ? num(r.reviewed_at) : null
});

const donationToRow = (d) => ({
  id: d.id,
  name: d.name || 'Anonymous',
  amount: num(d.amount),
  message: d.message || '',
  created_at: num(d.createdAt)
});

const rowToDonation = (r) => ({
  id: r.id,
  name: r.name || 'Anonymous',
  amount: num(r.amount),
  message: r.message || '',
  createdAt: num(r.created_at)
});

const sponsorToRow = (s) => ({ id: s.id, name: s.name, url: s.url, tier: s.tier || 'Signal', since: num(s.since) });
const rowToSponsor = (r) => ({ id: r.id, name: r.name, url: r.url, tier: r.tier || 'Signal', since: num(r.since) });

/* -------------------------------------------------- file store (fallback) */

// Hosts such as Vercel give the code a read-only disk. Then the file store
// keeps changes in memory for this instance only, and the app keeps running.
let fileWritable = true;

function saveNow() {
  if (!fileWritable) return false;
  const tmp = `${DB_FILE}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, DB_FILE);
    return true;
  } catch (err) {
    if (err.code === 'EROFS' || err.code === 'EACCES' || err.code === 'EPERM') {
      fileWritable = false;
      console.warn('[orbit] data folder is read-only; file store stays in memory. Use Supabase for saved data.');
      return false;
    }
    throw err;
  }
}

function fileSaveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveNow();
    } catch (err) {
      console.error('[orbit] save failed:', err.message);
    }
  }, 250);
}

function normalizeDb() {
  db.tools = db.tools || [];
  db.requests = db.requests || [];
  db.sponsors = db.sponsors || [];
  db.donations = db.donations || [];
  db.visitors = db.visitors || [];
  db.meta = db.meta || { createdAt: now(), visits: 0 };
  db.meta.categories = Array.isArray(db.meta.categories) ? db.meta.categories.filter(Boolean) : [];
  db.meta.upvotes = db.meta.upvotes && typeof db.meta.upvotes === 'object' && !Array.isArray(db.meta.upvotes)
    ? db.meta.upvotes
    : {};
  db.meta.likes = db.meta.likes && typeof db.meta.likes === 'object' && !Array.isArray(db.meta.likes)
    ? db.meta.likes
    : {};
  // Older saved tools may not have these counters yet.
  for (const tool of db.tools) {
    if (!Number.isFinite(tool.saves)) tool.saves = 0;
    if (!Number.isFinite(tool.upvotes)) tool.upvotes = 0;
  }
}

function loadFileDatabase() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) {
    db = seedDatabase();
    saveNow();
    console.log(`[orbit] seeded ${db.tools.length} tools into data/db.json`);
    return;
  }
  try {
    db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch (err) {
    console.error('[orbit] db.json is unreadable, reseeding:', err.message);
    db = seedDatabase();
    saveNow();
  }
  normalizeDb();
}

/* ---------------------------------------------- Supabase store (primary) */

const warn = (label) => (err) => console.error(`[orbit] ${label} write failed:`, (err && err.message) || err);

function persistTool(tool) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.upsert('orbit_tools', [toolToRow(tool)]);
}

function dropTool(id) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.remove('orbit_tools', id);
}

function persistRequest(request) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.upsert('orbit_requests', [requestToRow(request)]);
}

function persistDonation(donation) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.upsert('orbit_donations', [donationToRow(donation)]);
}

function persistSponsor(sponsor) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.upsert('orbit_sponsors', [sponsorToRow(sponsor)]);
}

function persistVisitor(id) {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  return sb.upsert('orbit_visitors', [{ id, first_seen: now() }], { skipExisting: true });
}

// One row per tool holds the visitors who upvoted it, so a restart keeps votes honest.
function persistVotes() {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  if (votesTimer) return Promise.resolve();
  votesTimer = setTimeout(() => {
    votesTimer = null;
    sb.upsert('orbit_meta', [{ key: 'upvotes', value: { votes: db.meta.upvotes || {} } }], { onConflict: 'key' })
      .catch(warn('upvotes'));
  }, 300);
  return Promise.resolve();
}

// Bookmark likes need the same per-visitor guard as upvotes.
function persistLikes() {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  if (likesTimer) return Promise.resolve();
  likesTimer = setTimeout(() => {
    likesTimer = null;
    sb.upsert('orbit_meta', [{ key: 'likes', value: { likes: db.meta.likes || {} } }], { onConflict: 'key' })
      .catch(warn('likes'));
  }, 300);
  return Promise.resolve();
}

// Custom categories change rarely; one short debounce is enough.
function persistCategories() {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  if (categoryTimer) return Promise.resolve();
  categoryTimer = setTimeout(() => {
    categoryTimer = null;
    sb.upsert('orbit_meta', [{ key: 'categories', value: { list: db.meta.categories || [] } }], { onConflict: 'key' })
      .catch(warn('categories'));
  }, 300);
  return Promise.resolve();
}

// Page views change on almost every request, so they are written at most every 1.5s.
function persistMeta() {
  if (STORE !== 'supabase') {
    fileSaveSoon();
    return Promise.resolve();
  }
  if (visitsTimer) return Promise.resolve();
  visitsTimer = setTimeout(() => {
    visitsTimer = null;
    sb.upsert('orbit_meta', [{ key: 'visits', value: { n: db.meta.visits || 0 } }], { onConflict: 'key' }).catch(warn('visits'));
  }, 1500);
  return Promise.resolve();
}

async function pushSeed() {
  await sb.upsert('orbit_tools', db.tools.map(toolToRow));
  if (db.sponsors.length) await sb.upsert('orbit_sponsors', db.sponsors.map(sponsorToRow));
  if (db.donations.length) await sb.upsert('orbit_donations', db.donations.map(donationToRow));
  if (db.requests.length) await sb.upsert('orbit_requests', db.requests.map(requestToRow));
  await sb.upsert('orbit_meta', [{ key: 'visits', value: { n: db.meta.visits || 0 } }], { onConflict: 'key' });
  await sb.upsert(
    'orbit_meta',
    [{ key: 'init', value: { tools: db.tools.length, at: now() } }],
    { onConflict: 'key' }
  );
}

async function loadSupabaseDatabase() {
  const [toolRows, requestRows, donationRows, sponsorRows, visitorRows, metaRows] = await Promise.all([
    sb.select('orbit_tools', 'select=*&order=created_at.desc'),
    sb.select('orbit_requests', 'select=*&order=created_at.desc'),
    sb.select('orbit_donations', 'select=*&order=created_at.desc'),
    sb.select('orbit_sponsors', 'select=*&order=since.desc'),
    sb.select('orbit_visitors', 'select=id,first_seen&order=first_seen.asc'),
    sb.select('orbit_meta', 'select=*')
  ]);

  const metaOf = (key) => {
    const row = metaRows.find((r) => r.key === key);
    return row ? row.value : null;
  };
  const init = metaOf('init');

  // Seed once, on an empty project. An emptied directory stays empty.
  if (!toolRows.length && !init) {
    db = seedDatabase();
    await pushSeed();
    console.log(`[orbit] seeded ${db.tools.length} tools into Supabase`);
    return;
  }

  db = {
    meta: {
      createdAt: init && num(init.at) ? num(init.at) : now(),
      visits: metaOf('visits') && metaOf('visits').n !== undefined ? num(metaOf('visits').n) : 0,
      seededTools: toolRows.length,
      categories: metaOf('categories') && Array.isArray(metaOf('categories').list) ? metaOf('categories').list : [],
      upvotes: metaOf('upvotes') && metaOf('upvotes').votes && typeof metaOf('upvotes').votes === 'object' ? metaOf('upvotes').votes : {},
      likes: metaOf('likes') && metaOf('likes').likes && typeof metaOf('likes').likes === 'object' ? metaOf('likes').likes : {}
    },
    tools: toolRows.map(rowToTool),
    requests: requestRows.map(rowToRequest),
    sponsors: sponsorRows.map(rowToSponsor),
    donations: donationRows.map(rowToDonation),
    visitors: visitorRows.map((v) => v.id)
  };
  normalizeDb();
}

async function bootStore() {
  if (sb.configured()) {
    try {
      await sb.assertSchema();
      await loadSupabaseDatabase();
      STORE = 'supabase';
      return;
    } catch (err) {
      console.error('[orbit] Supabase is not ready:', err.message);
      console.error('[orbit] fallback: data/db.json (run supabase/schema.sql once, then restart)');
    }
  } else {
    console.log('[orbit] no Supabase keys found; using data/db.json');
  }
  STORE = 'file';
  loadFileDatabase();
}

/* ------------------------------------------------------------- live state */

const liveVisitors = new Map(); // visitorId -> lastSeen
setInterval(() => {
  const cutoff = now() - LIVE_WINDOW_MS;
  for (const [id, seen] of liveVisitors) if (seen < cutoff) liveVisitors.delete(id);
}, 15 * 1000).unref();

const adminSessions = new Map(); // token -> expiry

function liveCount() {
  const cutoff = now() - LIVE_WINDOW_MS;
  let n = 0;
  for (const seen of liveVisitors.values()) if (seen >= cutoff) n += 1;
  return n;
}

// Trending reads a real 7-day window: stale counters are rolled over, not aged forever.
function rollWeek() {
  const t = now();
  const stale = [];
  for (const tool of db.tools) {
    const start = tool.weekStart || tool.createdAt || t;
    if (t - start > 7 * DAY) {
      tool.weekClicks = 0;
      tool.weekStart = t;
      stale.push(tool);
    }
  }
  for (const tool of stale) persistTool(tool).catch(warn('trending'));
}

function publicStats() {
  rollWeek();
  const clicks = db.tools.reduce((sum, t) => sum + (t.clicks || 0), 0);
  const weekClicks = db.tools.reduce((sum, t) => sum + (t.weekClicks || 0), 0);
  const donations = db.donations.reduce((sum, d) => sum + (d.amount || 0), 0);
  return {
    tools: db.tools.length,
    clicks,
    weekClicks,
    visitors: db.visitors.length,
    visits: db.meta.visits || 0,
    live: liveCount(),
    donationsTotal: Math.round(donations * 100) / 100,
    donationsCount: db.donations.length,
    coffees: db.donations.reduce((sum, d) => sum + Math.floor((d.amount || 0) / 3), 0),
    sponsors: db.sponsors.length,
    pending: db.requests.filter((r) => r.status === 'pending').length,
    approved: db.requests.filter((r) => r.status === 'approved').length,
    featured: db.tools.filter((t) => t.featured).length
  };
}

function activityFeed() {
  const items = [];
  for (const t of db.tools) {
    items.push({ type: 'tool', text: `${t.name} joined the directory`, at: t.createdAt, meta: t.category });
  }
  for (const d of db.donations) {
    items.push({ type: 'coffee', text: `${d.name} bought ${Math.max(1, Math.floor(d.amount / 3))} coffee${d.amount >= 6 ? 's' : ''}`, at: d.createdAt });
  }
  for (const s of db.sponsors) {
    items.push({ type: 'sponsor', text: `${s.name} became a ${s.tier} sponsor`, at: s.since });
  }
  return items.filter((i) => i.at).sort((a, b) => b.at - a.at).slice(0, 14);
}

function publicState() {
  const latest = [...db.tools].sort((a, b) => b.createdAt - a.createdAt).slice(0, 6);
  const trending = [...db.tools].sort((a, b) => b.weekClicks - a.weekClicks || b.clicks - a.clicks).slice(0, 6);
  return {
    tools: db.tools,
    latest,
    trending,
    sponsors: [...db.sponsors].sort((a, b) => b.since - a.since),
    donations: [...db.donations].sort((a, b) => b.createdAt - a.createdAt).slice(0, 12),
    stats: publicStats(),
    activity: activityFeed(),
    serverTime: now()
  };
}

/* ------------------------------------------------------------------ utils */

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function cookie(name, value, maxAge) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax; HttpOnly`;
}

function normalizeUrl(input) {
  let raw = clampStr(input, 400);
  if (!raw) return null;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  try {
    const url = new URL(raw);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!url.hostname.includes('.')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

const rateBuckets = new Map();
function rateLimited(ip, key, max, windowMs) {
  const bucketKey = `${key}:${ip}`;
  const t = now();
  const entry = rateBuckets.get(bucketKey) || { count: 0, reset: t + windowMs };
  if (t > entry.reset) {
    entry.count = 0;
    entry.reset = t + windowMs;
  }
  entry.count += 1;
  rateBuckets.set(bucketKey, entry);
  return entry.count > max;
}

/* --------------------------------------------------------------- visitors */

function visitorIdFor(req, res) {
  const cookies = parseCookies(req);
  let vid = cookies.orbit_vid;
  if (!vid || !/^[a-f0-9-]{10,64}$/i.test(vid)) {
    vid = uid();
    res.setHeader('Set-Cookie', cookie('orbit_vid', vid, 60 * 60 * 24 * 365));
    if (!db.visitors.includes(vid)) {
      db.visitors.push(vid);
      if (db.visitors.length > 100000) db.visitors.shift();
      persistVisitor(vid).catch(warn('visitor'));
    }
  } else if (!db.visitors.includes(vid)) {
    db.visitors.push(vid);
    persistVisitor(vid).catch(warn('visitor'));
  }
  return vid;
}

/* ---------------------------------------------------------------- routing */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8'
};

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.join(PUBLIC_DIR, path.normalize(rel).replace(/^([/\\])+/, ''));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api', ...]
  const method = req.method.toUpperCase();
  const ip = (req.socket.remoteAddress || 'local').replace(/^::ffff:/, '');

  /* --- session / heartbeat --- */
  if (parts[1] === 'ping' && method === 'POST') {
    const vid = visitorIdFor(req, res);
    const body = await readBody(req).catch(() => ({}));
    liveVisitors.set(vid, now());
    if (body && body.boot) {
      db.meta.visits = (db.meta.visits || 0) + 1;
      await persistMeta();
    }
    return sendJson(res, 200, { ok: true, live: liveCount(), visits: db.meta.visits || 0 });
  }

  if (parts[1] === 'state' && method === 'GET') {
    const vid = visitorIdFor(req, res);
    liveVisitors.set(vid, now());
    return sendJson(res, 200, publicState());
  }

  if (parts[1] === 'categories' && method === 'GET') {
    return sendJson(res, 200, { categories: knownCategories() });
  }

  /* --- outbound click --- */
  if (parts[1] === 'tools' && parts[3] === 'click' && method === 'POST') {
    const tool = db.tools.find((t) => t.id === parts[2]);
    if (!tool) return sendJson(res, 404, { error: 'Tool not found' });
    tool.clicks = (tool.clicks || 0) + 1;
    if (!tool.weekStart || now() - tool.weekStart > 7 * DAY) {
      tool.weekStart = now();
      tool.weekClicks = 0;
    }
    tool.weekClicks = (tool.weekClicks || 0) + 1;
    await persistTool(tool);
    return sendJson(res, 200, { ok: true, clicks: tool.clicks, weekClicks: tool.weekClicks, stats: publicStats() });
  }

  /* --- like (bookmark) signal: one per visitor per tool --- */
  if (parts[1] === 'tools' && parts[3] === 'save' && method === 'POST') {
    const tool = db.tools.find((t) => t.id === parts[2]);
    if (!tool) return sendJson(res, 404, { error: 'Tool not found' });
    const body = await readBody(req).catch(() => ({}));
    const want = body.on !== false;
    const vid = visitorIdFor(req, res);
    const likes = db.meta.likes || (db.meta.likes = {});
    const list = Array.isArray(likes[tool.id]) ? likes[tool.id] : [];
    const had = list.includes(vid);
    if (want && !had) {
      list.push(vid);
      tool.saves = (tool.saves || 0) + 1;
    } else if (!want && had) {
      list.splice(list.indexOf(vid), 1);
      tool.saves = Math.max(0, (tool.saves || 0) - 1);
    }
    likes[tool.id] = list;
    if (want !== had) {
      await persistTool(tool);
      await persistLikes();
    }
    return sendJson(res, 200, { ok: true, saves: tool.saves || 0, liked: list.includes(vid) });
  }

  /* --- upvote: one per visitor per tool, backed by the visitor cookie --- */
  if (parts[1] === 'tools' && parts[3] === 'upvote' && method === 'POST') {
    const tool = db.tools.find((t) => t.id === parts[2]);
    if (!tool) return sendJson(res, 404, { error: 'Tool not found' });
    const body = await readBody(req).catch(() => ({}));
    const want = body.voted !== false;
    const vid = visitorIdFor(req, res);
    const votes = db.meta.upvotes || (db.meta.upvotes = {});
    const list = Array.isArray(votes[tool.id]) ? votes[tool.id] : [];
    const had = list.includes(vid);
    if (want && !had) {
      list.push(vid);
      tool.upvotes = (tool.upvotes || 0) + 1;
    } else if (!want && had) {
      list.splice(list.indexOf(vid), 1);
      tool.upvotes = Math.max(0, (tool.upvotes || 0) - 1);
    }
    votes[tool.id] = list;
    if (want !== had) {
      await persistTool(tool);
      await persistVotes();
    }
    return sendJson(res, 200, { ok: true, upvotes: tool.upvotes || 0, voted: list.includes(vid) });
  }

  /* --- tool submission --- */
  if (parts[1] === 'requests' && method === 'POST') {
    if (rateLimited(ip, 'request', 8, 10 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many submissions. Try again later.' });
    }
    const body = await readBody(req);
    const name = clampStr(body.name, 80);
    const description = clampStr(body.description, 260);
    const url = normalizeUrl(body.url);
    if (name.length < 2) return sendJson(res, 400, { error: 'Give the tool a name (at least 2 characters).' });
    if (!url) return sendJson(res, 400, { error: 'That URL does not look valid.' });
    if (description.length < 15) return sendJson(res, 400, { error: 'Add a short description (15+ characters).' });
    if (db.tools.some((t) => t.url.replace(/\/$/, '') === url.replace(/\/$/, ''))) {
      return sendJson(res, 409, { error: 'This tool is already in the directory.' });
    }
    if (db.requests.some((r) => r.status === 'pending' && r.url.replace(/\/$/, '') === url.replace(/\/$/, ''))) {
      return sendJson(res, 409, { error: 'This tool is already waiting for review.' });
    }
    // Only register a new category once the submission itself is valid.
    const category = resolveCategory(body.category);
    const vid = visitorIdFor(req, res);
    const request = {
      id: uid(),
      name,
      url,
      description,
      category,
      submittedBy: clampStr(body.submittedBy, 40) || 'Anonymous',
      email: clampStr(body.email, 120),
      visitor: vid,
      status: 'pending',
      createdAt: now(),
      reviewedAt: null,
      note: ''
    };
    db.requests.unshift(request);
    await persistRequest(request);
    return sendJson(res, 201, { ok: true, request, stats: publicStats() });
  }

  if (parts[1] === 'requests' && parts[2] === 'mine' && method === 'GET') {
    const vid = parseCookies(req).orbit_vid;
    if (!vid) return sendJson(res, 200, { requests: [] });
    return sendJson(res, 200, { requests: db.requests.filter((r) => r.visitor === vid) });
  }

  /* --- donations ("buy me a coffee", demo checkout) --- */
  if (parts[1] === 'donate' && method === 'POST') {
    if (rateLimited(ip, 'donate', 12, 10 * 60 * 1000)) {
      return sendJson(res, 429, { error: 'Too many donations in a short time.' });
    }
    const body = await readBody(req);
    const amount = Math.round(Number(body.amount) * 100) / 100;
    if (!Number.isFinite(amount) || amount < 1 || amount > 500) {
      return sendJson(res, 400, { error: 'Choose an amount between $1 and $500.' });
    }
    const donation = {
      id: uid(),
      name: clampStr(body.name, 32) || 'Anonymous',
      amount,
      message: clampStr(body.message, 140),
      createdAt: now()
    };
    db.donations.unshift(donation);
    await persistDonation(donation);
    return sendJson(res, 201, { ok: true, donation, stats: publicStats(), donations: db.donations.slice(0, 12) });
  }

  /* --- admin --- */
  if (parts[1] === 'admin') {
    if (parts[2] === 'login' && method === 'POST') {
      if (rateLimited(ip, 'login', 8, 5 * 60 * 1000)) {
        return sendJson(res, 429, { error: 'Too many attempts. Wait 5 minutes.' });
      }
      const body = await readBody(req);
      if (!body.key || String(body.key) !== ADMIN_KEY) {
        return sendJson(res, 401, { error: 'Wrong access key.' });
      }
      const token = crypto.randomBytes(24).toString('hex');
      adminSessions.set(token, now() + 12 * 60 * 60 * 1000);
      res.setHeader('Set-Cookie', cookie('orbit_admin', token, 12 * 60 * 60));
      return sendJson(res, 200, { ok: true });
    }

    if (parts[2] === 'logout' && method === 'POST') {
      const token = parseCookies(req).orbit_admin;
      if (token) adminSessions.delete(token);
      res.setHeader('Set-Cookie', cookie('orbit_admin', '', 0));
      return sendJson(res, 200, { ok: true });
    }

    const token = parseCookies(req).orbit_admin;
    const expiry = token ? adminSessions.get(token) : 0;
    if (!expiry || expiry < now()) {
      return sendJson(res, 401, { error: 'Admin session expired. Sign in again.' });
    }

    if (parts[2] === 'session' && method === 'GET') {
      return sendJson(res, 200, { ok: true });
    }

    if (parts[2] === 'data' && method === 'GET') {
      return sendJson(res, 200, {
        tools: [...db.tools].sort((a, b) => b.createdAt - a.createdAt),
        requests: db.requests,
        donations: [...db.donations].sort((a, b) => b.createdAt - a.createdAt),
        sponsors: db.sponsors,
        categories: knownCategories(),
        stats: publicStats(),
        activity: activityFeed()
      });
    }

    if (parts[2] === 'tools' && method === 'POST') {
      const body = await readBody(req);
      const name = clampStr(body.name, 80);
      const url = normalizeUrl(body.url);
      const description = clampStr(body.description, 260);
      if (name.length < 2) return sendJson(res, 400, { error: 'Name is too short.' });
      if (!url) return sendJson(res, 400, { error: 'Invalid URL.' });
      if (description.length < 10) return sendJson(res, 400, { error: 'Description is too short.' });
      const tool = {
        id: uid(),
        name,
        url,
        description,
        category: resolveCategory(body.category),
        tags: Array.isArray(body.tags) ? body.tags.map((t) => clampStr(t, 24)).filter(Boolean).slice(0, 5) : [],
        clicks: 0,
        weekClicks: 0,
        weekStart: now(),
        saves: 0,
        upvotes: 0,
        featured: Boolean(body.featured),
        source: 'admin',
        createdAt: now(),
        approvedAt: now()
      };
      await persistTool(tool);
      db.tools.unshift(tool);
      return sendJson(res, 201, { ok: true, tool });
    }

    if (parts[2] === 'tools' && parts[3] && method === 'PATCH') {
      const tool = db.tools.find((t) => t.id === parts[3]);
      if (!tool) return sendJson(res, 404, { error: 'Tool not found' });
      const body = await readBody(req);
      if (typeof body.featured === 'boolean') tool.featured = body.featured;
      if (typeof body.description === 'string' && body.description.trim()) tool.description = clampStr(body.description, 260);
      await persistTool(tool);
      return sendJson(res, 200, { ok: true, tool });
    }

    if (parts[2] === 'tools' && parts[3] && method === 'DELETE') {
      const idx = db.tools.findIndex((t) => t.id === parts[3]);
      if (idx === -1) return sendJson(res, 404, { error: 'Tool not found' });
      const [removed] = db.tools.splice(idx, 1);
      if (db.meta.upvotes && db.meta.upvotes[removed.id]) {
        delete db.meta.upvotes[removed.id];
        persistVotes();
      }
      if (db.meta.likes && db.meta.likes[removed.id]) {
        delete db.meta.likes[removed.id];
        persistLikes();
      }
      await dropTool(removed.id);
      return sendJson(res, 200, { ok: true, removed: removed.id });
    }

    if (parts[2] === 'requests' && parts[3] && parts[4] === 'approve' && method === 'POST') {
      const request = db.requests.find((r) => r.id === parts[3]);
      if (!request) return sendJson(res, 404, { error: 'Request not found' });
      if (request.status !== 'pending') return sendJson(res, 409, { error: 'This request is already reviewed.' });
      if (db.tools.some((t) => t.url.replace(/\/$/, '') === request.url.replace(/\/$/, ''))) {
        return sendJson(res, 409, { error: 'A tool with this URL is already published.' });
      }
      const tool = {
        id: uid(),
        name: request.name,
        url: request.url,
        description: request.description,
        category: request.category,
        tags: [],
        clicks: 0,
        weekClicks: 0,
        weekStart: now(),
        saves: 0,
        upvotes: 0,
        featured: false,
        source: 'community',
        submittedBy: request.submittedBy,
        createdAt: now(),
        approvedAt: now()
      };
      request.status = 'approved';
      request.reviewedAt = now();
      await persistTool(tool);
      await persistRequest(request);
      db.tools.unshift(tool);
      return sendJson(res, 200, { ok: true, tool, request });
    }

    if (parts[2] === 'requests' && parts[3] && parts[4] === 'reject' && method === 'POST') {
      const request = db.requests.find((r) => r.id === parts[3]);
      if (!request) return sendJson(res, 404, { error: 'Request not found' });
      if (request.status !== 'pending') return sendJson(res, 409, { error: 'This request is already reviewed.' });
      const body = await readBody(req).catch(() => ({}));
      request.status = 'rejected';
      request.note = clampStr(body.note, 160) || 'Not a fit for the directory right now.';
      request.reviewedAt = now();
      await persistRequest(request);
      return sendJson(res, 200, { ok: true, request });
    }

    if (parts[2] === 'sponsors' && method === 'POST') {
      const body = await readBody(req);
      const sponsor = {
        id: uid(),
        name: clampStr(body.name, 40),
        url: normalizeUrl(body.url) || 'https://example.com',
        tier: ['Orbit', 'Nova', 'Signal'].includes(body.tier) ? body.tier : 'Signal',
        since: now()
      };
      if (sponsor.name.length < 2) return sendJson(res, 400, { error: 'Sponsor name is too short.' });
      await persistSponsor(sponsor);
      db.sponsors.push(sponsor);
      return sendJson(res, 201, { ok: true, sponsor });
    }

    return sendJson(res, 404, { error: 'Unknown admin route' });
  }

  return sendJson(res, 404, { error: 'Unknown API route' });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204).end();
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    handleApi(req, res, url).catch((err) => {
      console.error('[orbit] api error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: err.message || 'Server error' });
      else res.end();
    });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain' }).end('Method not allowed');
    return;
  }

  if (url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(
      JSON.stringify({ ok: true, uptime: process.uptime(), store: STORE, tools: db.tools.length })
    );
    return;
  }

  serveStatic(req, res, url.pathname);
});

/* ------------------------------------------------ entry point for a host */

// Vercel and other serverless hosts import this file instead of running it.
const ready = bootStore();

function handler(req, res) {
  ready.catch((err) => {
    console.error('[orbit] store boot failed:', err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Store is not ready: ' + (err.message || err) });
    else res.end();
  });
  return ready.then(() => server.emit('request', req, res));
}

// Hosts that load this file as a function need a function as the export.
module.exports = handler;
module.exports.handler = handler;
module.exports.ready = ready;
module.exports.server = server;

if (require.main === module) {
  ready
    .catch((err) => {
      console.error('[orbit] store boot failed:', err);
      process.exit(1);
    })
    .then(() => {
      server.listen(PORT, HOST, () => {
        const label = STORE === 'supabase' ? 'Supabase Postgres' : 'local data/db.json';
        console.log(`\n  ORBIT online → http://${HOST}:${PORT}`);
        console.log(`  store: ${label} · ${db.tools.length} tools · admin key: ${ADMIN_KEY}\n`);
      });
    });
}
