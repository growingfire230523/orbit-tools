/* ==========================================================================
   ORBIT — admin deck
   ========================================================================== */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

let adminData = null;

const esc = (v) => (window.Orbit ? window.Orbit.esc(v) : String(v ?? ''));
const fmt = (v) => (window.Orbit ? window.Orbit.fmt(v) : String(v ?? 0));
const money = (v) => (window.Orbit ? window.Orbit.money(v) : `$${v}`);
const timeAgo = (v) => (window.Orbit ? window.Orbit.timeAgo(v) : '');
const toast = (v) => window.Orbit && window.Orbit.toast(v);

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  let json = {};
  try { json = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new Error(json.error || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return json;
}

function showLogin(message = '') {
  $('#adminLogin').hidden = false;
  $('#adminDashboard').hidden = true;
  const status = $('#adminLoginStatus');
  if (status) {
    status.textContent = message;
    status.classList.toggle('is-error', Boolean(message));
  }
}

function showDashboard() {
  $('#adminLogin').hidden = true;
  $('#adminDashboard').hidden = false;
}

async function loadAdmin({ silent = false } = {}) {
  try {
    const json = await api('/api/admin/data');
    adminData = json;
    showDashboard();
    renderAdmin();
  } catch (err) {
    if (err.status === 401) showLogin(silent ? '' : 'Sign in to open the deck.');
    else toast(err.message);
  }
}

/* ------------------------------------------------------------------ render */
function renderAdmin() {
  if (!adminData) return;
  const { stats, requests, tools, donations, categories } = adminData;

  if (window.Orbit) window.Orbit.renderStats($('#adminStats'), stats);

  $('#queueCount').textContent = `${stats.pending} pending`;
  $('#adminToolCount').textContent = `${stats.tools} tools`;
  $('#adminFund').textContent = money(stats.donationsTotal);

  const pending = requests.filter((r) => r.status === 'pending');
  $('#adminPending').innerHTML = pending.length
    ? pending.map((r) => `
      <article class="queue-item">
        <h4>${esc(r.name)} <span class="card-cat">${esc(r.category)}</span>
          <a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">open ↗</a></h4>
        <p>${esc(r.description)}</p>
        <div class="queue-meta">
          <span class="queue-by">${esc(r.submittedBy)} · ${timeAgo(r.createdAt)}${r.email ? ` · ${esc(r.email)}` : ''}</span>
          <div class="queue-actions">
            <button class="mini-btn ok" data-approve="${r.id}">Approve</button>
            <button class="mini-btn no" data-reject="${r.id}">Reject</button>
          </div>
        </div>
      </article>`).join('')
    : '<p class="queue-empty">Queue clear. No tools waiting for review.</p>';

  const reviewed = requests.filter((r) => r.status !== 'pending').slice(0, 6);
  if (reviewed.length) {
    $('#adminPending').innerHTML += `<div class="panel-label" style="margin-top:14px">RECENTLY REVIEWED</div>` + reviewed.map((r) => `
      <div class="my-sub" style="padding:6px 0">
        <span>${esc(r.name)} <span class="status ${esc(r.status)}">${esc(r.status)}</span></span>
        <span class="activity-time">${timeAgo(r.reviewedAt || r.createdAt)}</span>
      </div>`).join('');
  }

  $('#adminTools').innerHTML = tools.map((t) => `
    <tr>
      <td><a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">${esc(t.name)}</a></td>
      <td class="muted">${esc(t.category)}</td>
      <td class="muted">${fmt(t.clicks)}</td>
      <td class="muted">${esc(t.source || 'curated')}</td>
      <td class="muted">${timeAgo(t.createdAt)}</td>
      <td><button class="toggle-feat ${t.featured ? 'on' : ''}" data-feature="${t.id}" data-on="${t.featured ? '1' : '0'}">${t.featured ? 'featured' : 'feature'}</button></td>
      <td><button class="mini-btn del" data-delete="${t.id}" title="Delete tool">✕</button></td>
    </tr>`).join('');

  $('#adminDonations').innerHTML = donations.length
    ? donations.map((d) => `
      <li>
        <span>${esc(d.name)}${d.message ? `<br><span class="queue-by">${esc(d.message)}</span>` : ''}</span>
        <span style="text-align:right"><b>${money(d.amount)}</b><br><span class="queue-by">${timeAgo(d.createdAt)}</span></span>
      </li>`).join('')
    : '<li class="queue-empty">No coffees yet.</li>';

  const catSelect = $('#adminCategory');
  if (catSelect) {
    const current = catSelect.value;
    catSelect.innerHTML = categories.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('') +
      '<option value="__new">＋ Add a new category…</option>';
    if (current) catSelect.value = current;
    if (catSelect.value !== current) catSelect.value = categories[0] || '__new';
    syncNewCategory();
  }
}

// The admin category picker shows a text box only for "new category".
function syncNewCategory(clear = false) {
  const select = $('#adminCategory');
  const input = $('#adminCategoryNew');
  if (!select || !input) return;
  const isNew = select.value === '__new';
  input.hidden = !isNew;
  input.required = isNew;
  if (!isNew && clear) input.value = '';
}

/* ----------------------------------------------------------------- actions */
async function approve(id) {
  try {
    await api(`/api/admin/requests/${encodeURIComponent(id)}/approve`, { method: 'POST' });
    toast('Approved. The tool is live.');
    await loadAdmin();
    window.Orbit?.loadState();
  } catch (err) { toast(err.message); }
}

async function reject(id) {
  try {
    await api(`/api/admin/requests/${encodeURIComponent(id)}/reject`, {
      method: 'POST',
      body: JSON.stringify({ note: 'Not a fit for the directory right now.' })
    });
    toast('Rejected. It stays in the archive.');
    await loadAdmin();
    window.Orbit?.loadState();
  } catch (err) { toast(err.message); }
}

async function removeTool(id) {
  const tool = adminData?.tools.find((t) => t.id === id);
  if (!tool) return;
  if (!window.confirm(`Delete “${tool.name}” from the directory?`)) return;
  try {
    await api(`/api/admin/tools/${encodeURIComponent(id)}`, { method: 'DELETE' });
    toast('Tool removed.');
    await loadAdmin();
    window.Orbit?.loadState();
  } catch (err) { toast(err.message); }
}

async function toggleFeature(id, on) {
  try {
    await api(`/api/admin/tools/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ featured: !on })
    });
    await loadAdmin();
    window.Orbit?.loadState();
  } catch (err) { toast(err.message); }
}

/* ------------------------------------------------------------------- bind */
function bind() {
  $('#adminLoginForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const key = $('#adminKey').value;
    const status = $('#adminLoginStatus');
    status.textContent = 'Verifying…';
    status.classList.remove('is-error');
    try {
      await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ key }) });
      $('#adminKey').value = '';
      status.textContent = '';
      await loadAdmin();
      toast('Uplink open.');
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('is-error');
    }
  });

  $('#adminLogout')?.addEventListener('click', async () => {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch { /* ignore */ }
    adminData = null;
    showLogin('Signed out.');
  });

  $('#adminRefresh')?.addEventListener('click', () => loadAdmin().then(() => toast('Deck refreshed.')));

  $('#adminPending')?.addEventListener('click', (e) => {
    const ok = e.target.closest('[data-approve]');
    const no = e.target.closest('[data-reject]');
    if (ok) approve(ok.dataset.approve);
    if (no) reject(no.dataset.reject);
  });

  $('#adminTools')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete]');
    const feat = e.target.closest('[data-feature]');
    if (del) removeTool(del.dataset.delete);
    if (feat) toggleFeature(feat.dataset.feature, feat.dataset.on === '1');
  });

  $('#adminAddForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const status = $('#adminAddStatus');
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.featured = form.querySelector('[name="featured"]').checked;
    if (payload.category === '__new') {
      const custom = String(payload.categoryNew || '').trim();
      if (custom.length < 2) {
        status.textContent = 'Give the new category a name (at least 2 characters).';
        status.classList.add('is-error');
        return;
      }
      payload.category = custom;
    }
    delete payload.categoryNew;
    status.textContent = 'Publishing…';
    status.classList.remove('is-error');
    try {
      await api('/api/admin/tools', { method: 'POST', body: JSON.stringify(payload) });
      status.textContent = 'Published to the directory.';
      form.reset();
      syncNewCategory(true);
      toast('Tool added and live.');
      await loadAdmin();
      window.Orbit?.loadState();
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('is-error');
    }
  });

  $('#adminSponsorForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    const status = $('#adminSponsorStatus');
    const payload = Object.fromEntries(new FormData(form).entries());
    status.textContent = 'Adding…';
    status.classList.remove('is-error');
    try {
      await api('/api/admin/sponsors', { method: 'POST', body: JSON.stringify(payload) });
      status.textContent = 'Sponsor added.';
      form.reset();
      toast('Sponsor added to the wall.');
      await loadAdmin();
      window.Orbit?.loadState();
    } catch (err) {
      status.textContent = err.message;
      status.classList.add('is-error');
    }
  });

  $('#adminCategory')?.addEventListener('change', () => syncNewCategory(true));
  document.addEventListener('orbit:admin-enter', () => loadAdmin({ silent: true }));
}

bind();

if (location.hash === '#admin') {
  setTimeout(() => loadAdmin({ silent: true }), 80);
}
