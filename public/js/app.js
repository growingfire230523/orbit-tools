/* ==========================================================================
   ORBIT — client
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const nf = new Intl.NumberFormat('en-US');
const money = (n) => `$${(Math.round(Number(n) * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

function fmt(n) {
  const value = Number(n) || 0;
  if (Math.abs(value) >= 1e6) return `${(value / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(0)}k`;
  if (Math.abs(value) >= 1000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return nf.format(value);
}

function esc(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function timeAgo(ts) {
  const diff = Date.now() - Number(ts);
  if (!Number.isFinite(diff)) return '—';
  const mins = Math.round(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.round(days / 30);
  if (months < 12) return `${months}mo ago`;
  return `${Math.round(months / 12)}y ago`;
}

const domainOf = (url) => {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
};
const initial = (name) => (String(name || '?').trim()[0] || '?').toUpperCase();

const STORE_KEY = 'orbit.bookmarks.v1';
const THEME_KEY = 'orbit.theme.v1';
const UPVOTE_KEY = 'orbit.upvotes.v1';

const saved = new Set((() => {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { return []; }
})());

const upvoted = new Set((() => {
  try { return JSON.parse(localStorage.getItem(UPVOTE_KEY) || '[]'); } catch { return []; }
})());

const data = {
  tools: [],
  latest: [],
  trending: [],
  sponsors: [],
  donations: [],
  stats: { tools: 0, clicks: 0, weekClicks: 0, visitors: 0, visits: 0, live: 0, donationsTotal: 0, donationsCount: 0, coffees: 0, sponsors: 0, pending: 0, approved: 0, featured: 0 },
  activity: [],
  loaded: false
};

const view = { q: '', category: 'All', sort: 'trending', limit: 12 };

/* ------------------------------------------------------------------ toast */
let toastTimer = null;
function toast(message) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = message;
  el.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('is-on'), 3200);
}

/* ------------------------------------------------------------------- boot */
function bootSequence() {
  const boot = $('#boot');
  if (!boot) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    boot.remove();
    return;
  }
  const log = $('#bootLog');
  const bar = $('#bootBar');
  const lines = [
    'orbit.sys ................ <b>online</b>',
    'loading signal index ..... <b>ok</b>',
    'linking click telemetry ... <b>ok</b>',
    'nebula shaders ........... <i>ready</i>',
    'welcome, explorer.'
  ];
  let i = 0;
  let done = false;
  const finish = () => {
    if (done) return;
    done = true;
    bar.style.width = '100%';
    setTimeout(() => boot.classList.add('is-done'), 260);
    setTimeout(() => boot.remove(), 1000);
  };
  const step = () => {
    if (done) return;
    if (i < lines.length) {
      log.innerHTML += `${lines[i]}\n`;
      bar.style.width = `${Math.round(((i + 1) / lines.length) * 100)}%`;
      i += 1;
      setTimeout(step, 190);
    } else {
      setTimeout(finish, 180);
    }
  };
  setTimeout(step, 120);
  const skip = () => finish();
  window.addEventListener('keydown', skip, { once: true });
  boot.addEventListener('click', skip);
  setTimeout(finish, 2200);
}

/* ------------------------------------------------------------------ theme */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#eef2f8' : '#05070d');
}
applyTheme(localStorage.getItem(THEME_KEY) || 'dark');

/* ----------------------------------------------------------------- cursors */
function initCursor() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  const dot = $('#cursorDot');
  const ring = $('#cursorRing');
  if (!dot || !ring) return;
  let mx = window.innerWidth / 2;
  let my = window.innerHeight / 2;
  let rx = mx;
  let ry = my;
  window.addEventListener('pointermove', (e) => {
    mx = e.clientX;
    my = e.clientY;
    document.body.classList.add('has-cursor');
    dot.style.translate = `${mx}px ${my}px`;
    const hot = e.target.closest('a, button, input, select, textarea, .tool-card, .latest-card');
    document.body.classList.toggle('cursor-hot', Boolean(hot));
  }, { passive: true });
  document.addEventListener('pointerleave', () => document.body.classList.remove('has-cursor'));
  const loop = () => {
    rx += (mx - rx) * 0.16;
    ry += (my - ry) * 0.16;
    ring.style.translate = `${rx}px ${ry}px`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

/* --------------------------------------------------------------- starfield */
function initStarfield() {
  const canvas = $('#starfield');
  if (!canvas) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ctx = canvas.getContext('2d');
  let w = 0;
  let h = 0;
  let dpr = 1;
  let stars = [];
  let pointerX = 0;
  let pointerY = 0;
  let scrollY = 0;

  const build = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(190, Math.round((w * h) / 14000));
    stars = Array.from({ length: count }, () => ({
      x: Math.random() * w,
      y: Math.random() * h,
      z: Math.random() * 0.8 + 0.2,
      r: Math.random() * 1.3 + 0.25,
      tw: Math.random() * Math.PI * 2,
      hue: Math.random() > 0.82 ? 'cyan' : Math.random() > 0.7 ? 'violet' : 'plain'
    }));
  };

  const colors = {
    plain: 'rgba(200, 220, 240, 0.55)',
    cyan: 'rgba(62, 240, 208, 0.8)',
    violet: 'rgba(139, 123, 255, 0.8)'
  };

  const draw = (t) => {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      const drift = (t * 0.004 * s.z) % (h + 40);
      let y = (s.y + drift + scrollY * s.z * 0.15) % (h + 40);
      if (y < 0) y += h + 40;
      const x = s.x + pointerX * s.z * 22;
      const yy = y + pointerY * s.z * 8;
      const alpha = 0.35 + Math.sin(t * 0.001 + s.tw) * 0.3;
      ctx.globalAlpha = Math.max(0.05, alpha);
      ctx.fillStyle = colors[s.hue];
      ctx.beginPath();
      ctx.arc(x, yy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    requestAnimationFrame(draw);
  };

  build();
  window.addEventListener('resize', build);
  window.addEventListener('pointermove', (e) => {
    pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
    pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
  }, { passive: true });
  window.addEventListener('scroll', () => { scrollY = window.scrollY; }, { passive: true });
  requestAnimationFrame(draw);
}

/* ---------------------------------------------------------------- counter */
const animated = new WeakSet();
function countUp(el, target, prefix = '', suffix = '') {
  if (!el) return;
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = 900;
  const start = performance.now();
  const from = 0;
  const render = (v) => {
    el.textContent = `${prefix}${Math.abs(v - Math.round(v)) > 0.001 ? v.toFixed(2) : nf.format(Math.round(v))}${suffix}`;
  };
  if (reduce) { render(target); return; }
  const tick = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - p, 3);
    render(from + (target - from) * eased);
    if (p < 1) requestAnimationFrame(tick);
    else render(target);
  };
  requestAnimationFrame(tick);
  animated.add(el);
}

/* ----------------------------------------------------------------- stats */
const STAT_DEFS = [
  { key: 'tools', label: 'Tools indexed', sub: (s) => `${s.featured} featured`, delta: () => 'live index' },
  { key: 'clicks', label: 'Outbound clicks', sub: () => 'all time', delta: (s) => `+${fmt(s.weekClicks)} this week` },
  { key: 'visitors', label: 'Unique visitors', sub: (s) => `${fmt(s.visits)} page loads`, delta: () => 'all time' },
  { key: 'live', label: 'Live right now', sub: () => 'last 45 sec', delta: () => 'heartbeat', live: true },
  { key: 'donationsTotal', label: 'Coffee fund', sub: (s) => `${s.donationsCount} supporters`, delta: (s) => `${s.coffees} coffees`, currency: true },
  { key: 'sponsors', label: 'Sponsors', sub: () => 'no paid ranking', delta: () => 'independent' }
];

function renderStats(container, stats) {
  if (!container) return;
  container.innerHTML = STAT_DEFS.map((def) => {
    const value = stats[def.key] || 0;
    const display = def.currency ? money(value) : fmt(value);
    return `
      <div class="stat reveal in">
        <div class="stat-label">${def.live ? '<i class="pulse-dot"></i>' : ''}${esc(def.label)}</div>
        <div class="stat-value" data-stat="${def.key}" data-raw="${value}">${display}</div>
        <div class="stat-delta ${def.live ? '' : 'neutral'}">${esc(def.delta(stats))}</div>
      </div>`;
  }).join('');
}

/* ------------------------------------------------------------------- hero */
function renderHero() {
  const s = data.stats;
  $('#heroToolCount').textContent = nf.format(s.tools);
  $('#heroVisitors').textContent = fmt(s.visitors);
  $('#heroClicks').textContent = fmt(s.clicks);
  $('#heroLive').textContent = nf.format(s.live);
  $('#heroTop').textContent = data.trending[0] ? data.trending[0].name : '—';
  $('#heroLatest').textContent = data.latest[0] ? data.latest[0].name : '—';
  $('#heroFund').textContent = money(s.donationsTotal);

  const bars = $('#heroBars');
  if (bars) {
    const values = [...data.trending].reverse();
    const max = Math.max(...values.map((t) => t.weekClicks || 0), 1);
    bars.innerHTML = values.map((t, i) => `<span style="height:${Math.max(8, Math.round(((t.weekClicks || 0) / max) * 100))}%" title="${esc(t.name)}: ${fmt(t.weekClicks)} clicks"></span>`).join('');
  }
}

function renderTicker() {
  const track = $('#tickerTrack');
  if (!track) return;
  const items = [...data.trending.map((t) => ({ name: t.name, meta: `${fmt(t.weekClicks)} clicks · trending` })), ...data.latest.map((t) => ({ name: t.name, meta: t.category }))];
  if (!items.length) return;
  const html = items.map((item) => `<span class="ticker-item"><i>◍</i> ${esc(item.name)} <b>${esc(item.meta)}</b></span>`).join('');
  track.innerHTML = html + html;
}

/* ----------------------------------------------------------------- latest */
const iconClicks = '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="8" cy="8" r="4.6"/></svg>';
const iconHeart = '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M8 13.2S2.6 10 2.6 6.4A3 3 0 0 1 8 4.5a3 3 0 0 1 5.4 1.9c0 3.6-5.4 6.8-5.4 6.8z"/></svg>';
const iconUp = '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.2l4.4 4.9H9.7v4.7H6.3V8.1H3.6z"/></svg>';

function renderLatest() {
  const rail = $('#latestRail');
  if (!rail) return;
  rail.innerHTML = data.latest.map((tool) => {
    const isNew = Date.now() - tool.createdAt < 7 * 864e5;
    const on = saved.has(tool.id);
    return `
      <article class="latest-card reveal in" data-tilt data-url="${esc(tool.url)}" data-tool-id="${tool.id}">
        <div class="latest-top">
          <span class="badge-new ${isNew ? '' : 'is-hot'}">${isNew ? 'new drop' : 'in orbit'}</span>
          <span class="latest-time">${timeAgo(tool.createdAt)}</span>
        </div>
        <h3><a href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tool-link="${tool.id}">${esc(tool.name)}</a></h3>
        <p>${esc(tool.description)}</p>
        <div class="latest-meta">
          <span>${esc(tool.category)} · ${esc(domainOf(tool.url))}</span>
          <span class="card-stats">
            <span class="meta-count" data-clicks-for="${tool.id}" title="Clicks">${iconClicks}<b>${fmt(tool.clicks)}</b></span>
            <button class="like ${on ? 'is-on' : ''}" data-bookmark="${tool.id}" data-likes-for="${tool.id}" aria-pressed="${on}" aria-label="${on ? 'Remove like' : 'Like'} ${esc(tool.name)}" title="${on ? 'Remove like' : 'Like'}">${iconHeart}<b>${fmt(tool.saves)}</b></button>
            <button class="upvote ${upvoted.has(tool.id) ? 'is-on' : ''}" data-upvote="${tool.id}" aria-pressed="${upvoted.has(tool.id)}" aria-label="Upvote ${esc(tool.name)}" title="Upvote">${iconUp}<b data-upvotes-for="${tool.id}">${fmt(tool.upvotes)}</b></button>
          </span>
        </div>
      </article>`;
  }).join('');
  if (data.latest[0]?.name) rail.dataset.first = data.latest[0].name;
}

/* --------------------------------------------------------------- trending */
function renderTrending() {
  const list = $('#trendingList');
  if (!list) return;
  const max = Math.max(...data.trending.map((t) => t.weekClicks || 0), 1);
  list.innerHTML = data.trending.map((tool, i) => `
    <article class="trend-row reveal in">
      <span class="trend-rank">${String(i + 1).padStart(2, '0')}</span>
      <div class="trend-main">
        <a class="trend-name" href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tool-link="${tool.id}">
          ${esc(tool.name)} <span class="arrow">↗</span>
        </a>
        <p class="trend-desc">${esc(tool.description)}</p>
      </div>
      <div class="trend-meter" title="${Math.round(((tool.weekClicks || 0) / max) * 100)}% of the top signal"><i style="width:${Math.round(((tool.weekClicks || 0) / max) * 100)}%"></i></div>
      <div class="trend-count"><span data-clicks-for="${tool.id}">${fmt(tool.weekClicks)}</span><small>this week</small></div>
    </article>`).join('');
}

/* -------------------------------------------------------------- directory */
const CATEGORY_ORDER = ['AI', 'Design', 'Dev', 'Productivity', 'Learning', 'Money', 'Audio', 'Video', 'Fun'];

function categoryCounts() {
  const counts = {};
  for (const t of data.tools) counts[t.category] = (counts[t.category] || 0) + 1;
  return counts;
}

function renderChips() {
  const row = $('#categoryChips');
  if (!row) return;
  const counts = categoryCounts();
  const cats = [...new Set([...CATEGORY_ORDER.filter((c) => counts[c]), ...Object.keys(counts).filter((c) => !CATEGORY_ORDER.includes(c))])];
  const chip = (value, label, count, extra = '') =>
    `<button class="chip ${view.category === value ? 'is-active' : ''} ${extra}" data-cat="${esc(value)}">${esc(label)}${count != null ? `<span class="chip-n">${count}</span>` : ''}</button>`;
  row.innerHTML = [
    chip('All', 'All', data.tools.length),
    ...cats.map((c) => chip(c, c, counts[c])),
    chip('Saved', '★ Saved', saved.size, 'is-saved')
  ].join('');
}

function filteredTools() {
  let list = [...data.tools];
  if (view.category === 'Saved') list = list.filter((t) => saved.has(t.id));
  else if (view.category !== 'All') list = list.filter((t) => t.category === view.category);

  const q = view.q.trim().toLowerCase();
  if (q) {
    list = list.filter((t) => `${t.name} ${t.description} ${t.category} ${(t.tags || []).join(' ')} ${domainOf(t.url)}`.toLowerCase().includes(q));
  }

  const sorters = {
    trending: (a, b) => (b.weekClicks || 0) - (a.weekClicks || 0) || (b.clicks || 0) - (a.clicks || 0),
    latest: (a, b) => b.createdAt - a.createdAt,
    az: (a, b) => a.name.localeCompare(b.name),
    clicks: (a, b) => (b.clicks || 0) - (a.clicks || 0)
  };
  return list.sort(sorters[view.sort] || sorters.trending);
}

function renderDirectory() {
  const grid = $('#directoryGrid');
  if (!grid) return;
  const list = filteredTools();
  const visible = list.slice(0, view.limit);
  const start = view.category === 'Saved' ? 0 : 0;

  grid.innerHTML = visible.map((tool, i) => {
    const on = saved.has(tool.id);
    const isNew = Date.now() - tool.createdAt < 7 * 864e5;
    return `
      <article class="tool-card reveal in ${on ? 'is-bookmarked' : ''}" data-tilt data-url="${esc(tool.url)}" data-tool-id="${tool.id}">
        <div class="card-top">
          <span class="card-index">No. ${String(start + i + 1).padStart(3, '0')}${isNew ? ' · new' : ''}</span>
        </div>
        <h3>
          <a href="${esc(tool.url)}" target="_blank" rel="noopener noreferrer" data-tool-link="${tool.id}">
            ${esc(tool.name)}
            <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 14L14 6M8 6h6v6"/></svg>
          </a>
        </h3>
        <p>${esc(tool.description)}</p>
        <div class="card-meta">
          <span class="card-cat">${esc(tool.category)}</span>
          <span>${esc(domainOf(tool.url))}</span>
          <span class="card-stats">
            <span class="card-clicks" data-clicks-for="${tool.id}" title="Clicks">${iconClicks}<b>${fmt(tool.clicks)}</b></span>
            <button class="like ${on ? 'is-on' : ''}" data-bookmark="${tool.id}" data-likes-for="${tool.id}" aria-pressed="${on}" aria-label="${on ? 'Remove like' : 'Like'} ${esc(tool.name)}" title="${on ? 'Remove like' : 'Like'}">${iconHeart}<b>${fmt(tool.saves)}</b></button>
            <button class="upvote ${upvoted.has(tool.id) ? 'is-on' : ''}" data-upvote="${tool.id}" aria-pressed="${upvoted.has(tool.id)}" aria-label="Upvote ${esc(tool.name)}" title="Upvote">${iconUp}<b data-upvotes-for="${tool.id}">${fmt(tool.upvotes)}</b></button>
          </span>
        </div>
      </article>`;
  }).join('');

  $('#dirEmpty').hidden = list.length > 0;
  const countEl = $('#dirCount');
  if (countEl) countEl.textContent = nf.format(list.length);
  const more = $('#loadMore');
  if (more) {
    const remaining = list.length - visible.length;
    more.hidden = remaining <= 0;
    more.textContent = `Load ${Math.min(12, remaining)} more tools`;
  }
  renderChips();
  bindTilt();
}

/* --------------------------------------------------------------- activity */
const activityIcon = { tool: '◍', coffee: '☕', sponsor: '✦' };

function renderActivity() {
  const feed = $('#activityFeed');
  if (!feed) return;
  feed.innerHTML = data.activity.slice(0, 8).map((item) => `
    <li>
      <span class="activity-icon">${activityIcon[item.type] || '·'}</span>
      <span>${esc(item.text)}</span>
      <span class="activity-time">${timeAgo(item.at)}</span>
    </li>`).join('') || '<li><span class="activity-icon">·</span><span>Waiting for the next signal…</span></li>';
}

/* ---------------------------------------------------------------- sponsors */
function renderSponsors() {
  const grid = $('#sponsorGrid');
  if (!grid) return;
  grid.innerHTML = data.sponsors.map((sponsor) => `
    <a class="sponsor reveal in" href="${esc(sponsor.url)}" target="_blank" rel="noopener noreferrer">
      <span class="sponsor-mark">${esc(initial(sponsor.name))}</span>
      <span>
        <span class="sponsor-name">${esc(sponsor.name)}</span>
        <span class="sponsor-tier t-${esc((sponsor.tier || '').toLowerCase())}">${esc(sponsor.tier)} sponsor</span>
      </span>
    </a>`).join('');
}

/* -------------------------------------------------------------------- fund */
function renderFund() {
  const s = data.stats;
  $('#fundTotal').textContent = money(s.donationsTotal);
  $('#fundCount').textContent = nf.format(s.donationsCount);
  const pct = Math.min(100, Math.round((s.donationsTotal / 300) * 100));
  $('#fundBar').style.width = `${pct}%`;
  $('#fundPct').textContent = `${pct}% of $300`;

  const wall = data.donations.map((d) => `<span class="donor-chip">${esc(d.name)}<b>${money(d.amount)}</b></span>`).join('');
  $('#donorWall').innerHTML = wall;
  const dm = $('#donateWall');
  if (dm) dm.innerHTML = wall;
}

/* ------------------------------------------------------------------ clock */
function startClock() {
  const el = $('#heroClock');
  if (!el) return;
  const tick = () => {
    el.textContent = new Date().toLocaleTimeString('en-GB', { hour12: false });
  };
  tick();
  setInterval(tick, 1000);
}

/* ------------------------------------------------------------------ tilt */
let tiltBound = false;
function bindTilt() {
  if (tiltBound) return;
  tiltBound = true;
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  document.addEventListener('pointermove', (e) => {
    const card = e.target.closest('.tool-card, .latest-card');
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    card.style.setProperty('--mx', `${Math.round(px * 100)}%`);
    card.style.setProperty('--my', `${Math.round(py * 100)}%`);
    card.style.transform = `perspective(800px) rotateX(${(0.5 - py) * 3}deg) rotateY(${(px - 0.5) * 3}deg) translateY(-1px)`;
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    const card = e.target.closest('.tool-card, .latest-card');
    if (card && !card.contains(e.relatedTarget)) card.style.transform = '';
  }, { passive: true });
}

function initMagnets() {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest('.magnet');
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = (e.clientX - (r.left + r.width / 2)) / r.width;
    const dy = (e.clientY - (r.top + r.height / 2)) / r.height;
    el.style.transform = `translate(${dx * 5}px, ${dy * 4}px)`;
  }, { passive: true });
  document.addEventListener('pointerout', (e) => {
    const el = e.target.closest('.magnet');
    if (el && !el.contains(e.relatedTarget)) el.style.transform = '';
  }, { passive: true });
}

/* --------------------------------------------------------------- bookmarks */
function persistSaved() {
  localStorage.setItem(STORE_KEY, JSON.stringify([...saved]));
  document.dispatchEvent(new CustomEvent('orbit:saved-change'));
}

function updateSavedUI() {
  const count = $('#savedCount');
  if (count) count.textContent = saved.size;
  $$('[data-bookmark]').forEach((btn) => {
    const on = saved.has(btn.dataset.bookmark);
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
    const card = btn.closest('.tool-card');
    if (card) card.classList.toggle('is-bookmarked', on);
  });
  const chip = $('.chip[data-cat="Saved"] .chip-n');
  if (chip) chip.textContent = saved.size;
}

function toggleBookmark(id) {
  const tool = data.tools.find((t) => t.id === id);
  if (!tool) return;
  const on = !saved.has(id);
  if (on) saved.add(id);
  else saved.delete(id);
  tool.saves = Math.max(0, (tool.saves || 0) + (on ? 1 : -1));
  paintCounts(tool);
  toast(on ? `Liked ${tool.name}. It stays on this device.` : `Removed your like from ${tool.name}.`);
  if (on) {
    const pill = document.querySelector('.saved-pill');
    if (pill) {
      pill.classList.remove('is-bump');
      void pill.offsetWidth;
      pill.classList.add('is-bump');
    }
  }
  persistSaved();
  updateSavedUI();
  if (view.category === 'Saved') renderDirectory();
  fetch(`/api/tools/${encodeURIComponent(id)}/save`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on })
  })
    .then((r) => r.json())
    .then((res) => {
      if (res && typeof res.saves === 'number') {
        tool.saves = res.saves;
        paintCounts(tool);
      }
    })
    .catch(() => {});
}

/* ------------------------------------------------------------ card counts */
function paintCounts(tool) {
  const on = upvoted.has(tool.id);
  document.querySelectorAll(`[data-upvote="${tool.id}"]`).forEach((btn) => {
    btn.classList.toggle('is-on', on);
    btn.setAttribute('aria-pressed', String(on));
  });
  document.querySelectorAll(`[data-upvotes-for="${tool.id}"]`).forEach((el) => {
    el.textContent = fmt(tool.upvotes || 0);
  });
  document.querySelectorAll(`[data-likes-for="${tool.id}"]`).forEach((el) => {
    const b = el.querySelector('b');
    if (b) b.textContent = fmt(tool.saves || 0);
    else el.textContent = `♥ ${fmt(tool.saves || 0)}`;
  });
  document.querySelectorAll(`[data-clicks-for="${tool.id}"]`).forEach((el) => {
    const b = el.querySelector('b');
    if (b) b.textContent = fmt(tool.clicks || 0);
    else el.textContent = `◍ ${fmt(tool.clicks || 0)}`;
  });
}

async function toggleUpvote(id) {
  const tool = data.tools.find((t) => t.id === id);
  if (!tool) return;
  const next = !upvoted.has(id);
  const before = { on: upvoted.has(id), count: tool.upvotes || 0 };
  if (next) upvoted.add(id);
  else upvoted.delete(id);
  tool.upvotes = Math.max(0, (tool.upvotes || 0) + (next ? 1 : -1));
  localStorage.setItem(UPVOTE_KEY, JSON.stringify([...upvoted]));
  paintCounts(tool);
  try {
    const res = await fetch(`/api/tools/${encodeURIComponent(id)}/upvote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voted: next })
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Upvote failed.');
    tool.upvotes = json.upvotes;
    if (json.voted) upvoted.add(tool.id);
    else upvoted.delete(tool.id);
    toast(json.voted ? `Upvoted ${tool.name}.` : `Upvote removed from ${tool.name}.`);
  } catch (err) {
    if (before.on) upvoted.add(tool.id);
    else upvoted.delete(tool.id);
    tool.upvotes = before.count;
    toast(err.message || 'Could not save your upvote.');
  }
  localStorage.setItem(UPVOTE_KEY, JSON.stringify([...upvoted]));
  paintCounts(tool);
}

/* ----------------------------------------------------------------- clicks */
function trackClick(toolId) {
  const tool = data.tools.find((t) => t.id === toolId);
  if (tool) {
    tool.clicks = (tool.clicks || 0) + 1;
    tool.weekClicks = (tool.weekClicks || 0) + 1;
  }
  fetch(`/api/tools/${encodeURIComponent(toolId)}/click`, { method: 'POST' })
    .then((r) => r.json())
    .then((res) => {
      if (res && res.stats) {
        data.stats.clicks = res.stats.clicks;
        data.stats.weekClicks = res.stats.weekClicks;
        renderStats($('#statTiles'), data.stats);
      }
      const tool = data.tools.find((t) => t.id === toolId);
      if (tool && res && typeof res.clicks === 'number') {
        tool.clicks = res.clicks;
        paintCounts(tool);
      }
    })
    .catch(() => {});
}

/* ----------------------------------------------------------------- palette */
let paletteIndex = 0;
let paletteItems = [];

function openPalette() {
  const overlay = $('#palette');
  overlay.hidden = false;
  const input = $('#paletteInput');
  input.value = view.q;
  input.focus();
  input.select();
  paletteRender(input.value);
}

function closePalette() {
  $('#palette').hidden = true;
}

function paletteRender(query) {
  const q = query.trim().toLowerCase();
  paletteItems = data.tools
    .filter((t) => !q || `${t.name} ${t.description} ${t.category} ${(t.tags || []).join(' ')}`.toLowerCase().includes(q))
    .slice(0, 8);
  paletteIndex = 0;
  const list = $('#paletteResults');
  list.innerHTML = paletteItems.length
    ? paletteItems.map((t, i) => `
      <li><button data-palette-id="${t.id}" class="${i === 0 ? 'is-active' : ''}">
        <span>
          <span class="p-name">${esc(t.name)}</span>
          <span class="p-desc">${esc(t.description)}</span>
        </span>
        <span class="p-cat">${esc(t.category)}</span>
      </button></li>`).join('')
    : '<li class="palette-empty">No match. Try “notes”, “design” or “AI”.</li>';
}

function paletteMove(delta) {
  const buttons = $$('#paletteResults button');
  if (!buttons.length) return;
  paletteIndex = (paletteIndex + delta + buttons.length) % buttons.length;
  buttons.forEach((b, i) => b.classList.toggle('is-active', i === paletteIndex));
  buttons[paletteIndex].scrollIntoView({ block: 'nearest' });
}

function paletteOpen(index) {
  const tool = paletteItems[index];
  if (!tool) return;
  trackClick(tool.id);
  window.open(tool.url, '_blank', 'noopener');
  closePalette();
  toast(`Launching ${tool.name} ↗`);
}

/* ------------------------------------------------------------------ donate */
let donateAmount = 5;

function openDonate() {
  $('#donateModal').hidden = false;
  $('#donateStatus').textContent = '';
  renderFund();
}

function closeDonate() { $('#donateModal').hidden = true; }

function setAmount(value) {
  donateAmount = Number(value) || 5;
  $('#donateAmount').value = donateAmount;
  $('#donateAmountLabel').textContent = nf.format(donateAmount);
  $$('#amountRow .amount').forEach((b) => b.classList.toggle('is-active', Number(b.dataset.amount) === donateAmount));
}

/* ------------------------------------------------------------------ submit */
async function refreshMySubmissions() {
  const box = $('#mySubmissions');
  if (!box) return;
  try {
    const res = await fetch('/api/requests/mine');
    const json = await res.json();
    const list = json.requests || [];
    box.innerHTML = list.length
      ? `<span class="panel-label">YOUR SUBMISSIONS</span>${list.slice(0, 4).map((r) => `
        <div class="my-sub">
          <span>${esc(r.name)} <span class="status ${esc(r.status)}">${esc(r.status)}</span></span>
          <span class="activity-time">${timeAgo(r.createdAt)}</span>
        </div>`).join('')}`
      : '';
  } catch { /* offline is fine */ }
}

/* --------------------------------------------------------------- rendering */
const NEW_CAT = '__new';

function categoryOptions(selected = '') {
  const cats = [...new Set([...CATEGORY_ORDER, ...data.tools.map((t) => t.category)])].filter(Boolean);
  const html = cats.map((c) => `<option value="${esc(c)}"${c === selected ? ' selected' : ''}>${esc(c)}</option>`).join('');
  return `${html}<option value="${NEW_CAT}">＋ Add a new category…</option>`;
}

function populateCategories() {
  const el = $('#submitCategory');
  if (!el) return;
  const current = el.value;
  el.innerHTML = categoryOptions(current);
  if (current) el.value = current;
}

// Show a text box only when the picker is set to "new category".
function wireCategoryPicker(selectSel, inputSel) {
  const select = $(selectSel);
  const input = $(inputSel);
  if (!select || !input) return;
  const sync = () => {
    const isNew = select.value === NEW_CAT;
    input.hidden = !isNew;
    input.required = isNew;
    if (isNew) input.focus();
  };
  select.addEventListener('change', sync);
  sync();
}

function refreshCategoryInput(selectSel, inputSel) {
  const select = $(selectSel);
  const input = $(inputSel);
  if (!select || !input) return;
  const isNew = select.value === NEW_CAT;
  input.hidden = !isNew;
  input.required = isNew;
  if (!isNew) input.value = '';
}

// Turn "new category" picks into a plain category name before sending.
function takenCategory(payload, inputSel) {
  if (payload.category !== NEW_CAT) return null;
  const custom = String(payload.categoryNew || '').trim();
  if (custom.length < 2) return 'Give the new category a name (at least 2 characters).';
  payload.category = custom;
  delete payload.categoryNew;
  return null;
}

function renderAll() {
  populateCategories();
  renderHero();
  renderTicker();
  renderStats($('#statTiles'), data.stats);
  renderLatest();
  renderTrending();
  renderDirectory();
  renderActivity();
  renderSponsors();
  renderFund();
  updateSavedUI();
  refreshMySubmissions();
  if (pendingHash) {
    const hash = pendingHash;
    pendingHash = '';
    setTimeout(() => scrollToHash(hash), 120);
  }
}

async function loadState() {
  try {
    const res = await fetch('/api/state', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`state ${res.status}`);
    const json = await res.json();
    Object.assign(data, json, { loaded: true });
    renderAll();
  } catch (err) {
    console.warn('[orbit] could not load state', err);
    toast('Could not reach the directory. Is the server running?');
  }
}

/* ------------------------------------------------------------------- ping */
function startHeartbeat() {
  const ping = (boot) => fetch('/api/ping', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ boot, at: Date.now() })
  }).then((r) => r.json()).catch(() => null);

  ping(true);
  setInterval(() => ping(false), 25000);
}

/* --------------------------------------------------------------- hash view */
function setAdminView(on) {
  const main = $('#siteMain');
  const admin = $('#adminView');
  if (!main || !admin) return;
  main.hidden = on;
  admin.hidden = !on;
  document.body.classList.toggle('is-admin', on);
  if (on) {
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    document.dispatchEvent(new CustomEvent('orbit:admin-enter'));
  }
}

let pendingHash = '';

function scrollToHash(hash) {
  const target = document.querySelector(hash);
  if (!target) return;
  target.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function handleHash() {
  const onAdmin = location.hash === '#admin';
  setAdminView(onAdmin);
  if (!onAdmin && location.hash && location.hash !== '#top') {
    // Wait for the directory to render, or the anchor moves as content grows.
    if (!data.loaded) pendingHash = location.hash;
    else setTimeout(() => scrollToHash(location.hash), 80);
  }
}

/* ----------------------------------------------------------------- events */
function bindEvents() {
  $('#themeBtn')?.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    applyTheme(next);
    toast(next === 'light' ? 'Light mode online.' : 'Dark mode online.');
  });

  const navToggle = $('#navToggle');
  navToggle?.addEventListener('click', () => {
    const open = $('#siteNav').classList.toggle('is-open');
    navToggle.setAttribute('aria-expanded', String(open));
  });
  $$('.nav-links a, .nav .brand').forEach((a) => a.addEventListener('click', () => {
    $('#siteNav').classList.remove('is-open');
    navToggle?.setAttribute('aria-expanded', 'false');
  }));

  window.addEventListener('scroll', () => {
    $('#siteNav').classList.toggle('is-stuck', window.scrollY > 24);
  }, { passive: true });
  $('#siteNav').classList.toggle('is-stuck', window.scrollY > 24);

  $('#savedJump')?.addEventListener('click', () => {
    view.category = 'Saved';
    view.limit = 12;
    renderDirectory();
    setTimeout(() => $('#directory')?.scrollIntoView({ behavior: 'smooth' }), 40);
  });

  $('#paletteBtn')?.addEventListener('click', openPalette);
  $('#palette')?.addEventListener('click', (e) => { if (e.target.id === 'palette') closePalette(); });
  $('#paletteInput')?.addEventListener('input', (e) => paletteRender(e.target.value));
  $('#paletteInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); paletteMove(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); paletteMove(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); paletteOpen(paletteIndex); }
  });
  $('#paletteResults')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-palette-id]');
    if (!btn) return;
    const idx = paletteItems.findIndex((t) => t.id === btn.dataset.paletteId);
    paletteOpen(idx);
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if ($('#palette').hidden) openPalette(); else closePalette();
      return;
    }
    if (e.key === 'Escape') {
      closePalette();
      closeDonate();
      if ($('#sponsorModal')) $('#sponsorModal').hidden = true;
      return;
    }
    if (e.key === '/' && !typing) {
      e.preventDefault();
      $('#dirSearch')?.focus();
      $('#directory')?.scrollIntoView({ behavior: 'smooth' });
    }
    if (e.key === 'k' && !typing && !e.metaKey && !e.ctrlKey) {
      openPalette();
    }
  });

  // hero search
  $('#heroSearch')?.addEventListener('submit', (e) => {
    e.preventDefault();
    applyQuery($('#heroSearchInput').value);
  });
  $('#heroSearchInput')?.addEventListener('input', (e) => {
    if (e.target.value.length > 1) applyQuery(e.target.value, false);
  });

  function applyQuery(value, scroll = true) {
    view.q = value;
    view.limit = 12;
    if (view.category === 'Saved' && !saved.size) view.category = 'All';
    $('#dirSearch').value = value;
    renderDirectory();
    if (scroll) $('#directory')?.scrollIntoView({ behavior: 'smooth' });
  }

  $('#dirSearch')?.addEventListener('input', (e) => {
    view.q = e.target.value;
    view.limit = 12;
    renderDirectory();
  });
  $('#sortSelect')?.addEventListener('change', (e) => {
    view.sort = e.target.value;
    renderDirectory();
  });
  $$('[data-set-sort]').forEach((a) => a.addEventListener('click', () => {
    view.sort = a.dataset.setSort;
    if ($('#sortSelect')) $('#sortSelect').value = view.sort;
    renderDirectory();
  }));
  $('#categoryChips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-cat]');
    if (!chip) return;
    view.category = chip.dataset.cat;
    view.limit = 12;
    renderDirectory();
  });
  $('#loadMore')?.addEventListener('click', () => {
    view.limit += 12;
    renderDirectory();
  });

  // bookmark + outbound click delegation
  let railDragged = false;
  document.addEventListener('click', (e) => {
    const bm = e.target.closest('[data-bookmark]');
    if (bm) {
      e.preventDefault();
      toggleBookmark(bm.dataset.bookmark);
      return;
    }
    const up = e.target.closest('[data-upvote]');
    if (up) {
      e.preventDefault();
      toggleUpvote(up.dataset.upvote);
      return;
    }
    const link = e.target.closest('[data-tool-link]');
    if (link) {
      trackClick(link.dataset.toolLink);
      return;
    }
    // whole card is clickable; a rail drag must not open the site
    const card = e.target.closest('.tool-card[data-url], .latest-card[data-url]');
    if (!card) return;
    if (railDragged) {
      railDragged = false;
      return;
    }
    if (card.dataset.toolId) trackClick(card.dataset.toolId);
    if (card.dataset.url) window.open(card.dataset.url, '_blank', 'noopener');
  });

  // rail controls + drag
  const rail = $('#latestRail');
  const scrollRail = (dir) => rail?.scrollBy({ left: dir * 360, behavior: 'smooth' });
  $('#railPrev')?.addEventListener('click', () => scrollRail(-1));
  $('#railNext')?.addEventListener('click', () => scrollRail(1));
  if (rail) {
    let down = false;
    let startX = 0;
    let startLeft = 0;
    rail.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      down = true;
      railDragged = false;
      startX = e.clientX;
      startLeft = rail.scrollLeft;
      rail.classList.add('is-dragging');
    });
    window.addEventListener('pointermove', (e) => {
      if (!down) return;
      if (Math.abs(e.clientX - startX) > 8) railDragged = true;
      rail.scrollLeft = startLeft - (e.clientX - startX);
    });
    window.addEventListener('pointerup', () => {
      down = false;
      rail.classList.remove('is-dragging');
    });
  }

  // toast + modals
  $('#supportBtnTop')?.addEventListener('click', openDonate);
  $('#donateBtn')?.addEventListener('click', openDonate);
  $('#footerDonate')?.addEventListener('click', (e) => { e.preventDefault(); openDonate(); });
  $('#donateClose')?.addEventListener('click', closeDonate);
  $('#donateModal')?.addEventListener('click', (e) => { if (e.target.id === 'donateModal') closeDonate(); });
  $('#amountRow')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.amount');
    if (btn) setAmount(btn.dataset.amount);
  });
  $('#donateAmount')?.addEventListener('input', (e) => setAmount(e.target.value));

  $('#sponsorCta')?.addEventListener('click', () => { $('#sponsorModal').hidden = false; });
  $('#sponsorClose')?.addEventListener('click', () => { $('#sponsorModal').hidden = true; });
  $('#sponsorModal')?.addEventListener('click', (e) => { if (e.target.id === 'sponsorModal') $('#sponsorModal').hidden = true; });
  $('#sponsorSend')?.addEventListener('click', () => {
    const email = $('#sponsorEmail').value.trim();
    const status = $('#sponsorStatus');
    if (!/.+@.+\..+/.test(email)) {
      status.textContent = 'Add a valid email so we can reply.';
      status.classList.add('is-error');
      return;
    }
    status.classList.remove('is-error');
    status.textContent = 'Opening your mail app with the sponsor request…';
    window.location.href = `mailto:sponsors@orbit.example?subject=${encodeURIComponent('ORBIT sponsorship') }&body=${encodeURIComponent(`Hi ORBIT team,\n\nI'd like the sponsor deck.\nReply to: ${email}`)}`;
  });

  // category pickers (user submit + admin add)
  wireCategoryPicker('#submitCategory', '#submitCategoryNew');
  wireCategoryPicker('#adminCategory', '#adminCategoryNew');

  // submit form
  const form = $('#submitForm');
  const desc = form?.querySelector('[name="description"]');
  desc?.addEventListener('input', () => {
    const counter = form.querySelector('[data-count-for="description"]');
    if (counter) counter.textContent = desc.value.length;
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const status = $('#submitStatus');
    const btn = form.querySelector('button[type="submit"]');
    const payload = Object.fromEntries(new FormData(form).entries());
    const catError = takenCategory(payload, '#submitCategoryNew');
    status.classList.remove('is-error');
    if (catError) {
      status.textContent = catError;
      status.classList.add('is-error');
      return;
    }
    status.textContent = 'Sending to the review queue…';
    btn.disabled = true;
    try {
      const res = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Submission failed.');
      status.textContent = `Queued for review. Reference ${String(json.request.id).slice(0, 8).toUpperCase()}.`;
      form.reset();
      refreshCategoryInput('#submitCategory', '#submitCategoryNew');
      if (form.querySelector('[data-count-for="description"]')) form.querySelector('[data-count-for="description"]').textContent = '0';
      toast('Submission received. An admin will review it.');
      refreshMySubmissions();
      data.stats.pending = json.stats.pending;
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('is-error');
    } finally {
      btn.disabled = false;
    }
  });

  // donate form
  $('#donateForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const status = $('#donateStatus');
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.amount = donateAmount;
    status.classList.remove('is-error');
    status.textContent = 'Warming up the coffee machine…';
    try {
      const res = await fetch('/api/donate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Donation failed.');
      data.stats.donationsTotal = json.stats.donationsTotal;
      data.stats.donationsCount = json.stats.donationsCount;
      data.stats.coffees = json.stats.coffees;
      data.donations = json.donations;
      renderFund();
      renderStats($('#statTiles'), data.stats);
      renderHero();
      form.reset();
      setAmount(5);
      status.textContent = `Thank you, ${json.donation.name}. ${money(json.stats.donationsTotal)} raised so far.`;
      toast('Coffee received. The fund is updated.');
      closeDonate();
      document.dispatchEvent(new CustomEvent('orbit:data-changed'));
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('is-error');
    }
  });
}

/* -------------------------------------------------------------- reveal obs */
function initReveal() {
  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('in');
      io.unobserve(entry.target);
    }
  }, { rootMargin: '280px 0px -6% 0px' });
  $$('.section-head, .stats, .hud, .hero-copy > *, .panel').forEach((el) => {
    el.classList.add('reveal');
    const rect = el.getBoundingClientRect();
    // Anything already on screen, or above it, must be visible right away.
    if (rect.top < window.innerHeight * 0.94) el.classList.add('in');
    else io.observe(el);
  });
  // Jumping to a deep hash can skip past unseen blocks: reveal them on scroll too.
  window.addEventListener('scroll', () => {
    $$('.reveal:not(.in)').forEach((el) => {
      if (el.getBoundingClientRect().top < window.innerHeight) el.classList.add('in');
    });
  }, { passive: true });
}

/* --------------------------------------------------------------------- init */
bootSequence();
initCursor();
initStarfield();
initMagnets();
initReveal();
bindEvents();
startClock();
handleHash();
window.addEventListener('hashchange', handleHash);
loadState();
startHeartbeat();
setInterval(loadState, 60000);

window.Orbit = {
  data,
  get saved() { return saved; },
  toast,
  esc,
  fmt,
  money,
  timeAgo,
  renderStats,
  renderFund,
  loadState,
  STAT_DEFS
};
