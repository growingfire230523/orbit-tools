'use strict';

/**
 * Minimal Supabase PostgREST client. Uses the built-in fetch: no npm install.
 * Server side only. The service role key never reaches the browser.
 */

const TIMEOUT_MS = 20000;

let cfg = null;

function init({ url, key, service }) {
  cfg = {
    url: String(url).replace(/\/+$/, ''),
    key: String(key),
    service: Boolean(service)
  };
}

const configured = () => Boolean(cfg);
const hasServiceRole = () => Boolean(cfg && cfg.service);

async function request(method, path, opts = {}) {
  const headers = {
    apikey: cfg.key,
    Authorization: `Bearer ${cfg.key}`,
    Accept: 'application/json'
  };
  if (opts.prefer) headers.Prefer = opts.prefer;
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${cfg.url}/rest/v1/${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    signal: AbortSignal.timeout(TIMEOUT_MS)
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }

  if (!res.ok) {
    const info = data && typeof data === 'object' ? data : {};
    const err = new Error(info.message || info.hint || info.details || `Supabase returned ${res.status}`);
    err.status = res.status;
    err.code = info.code;
    throw err;
  }
  return data;
}

const select = (table, query) => request('GET', `${table}?${query}`);

function upsert(table, rows, opts = {}) {
  const conflict = encodeURIComponent(opts.onConflict || 'id');
  return request('POST', `${table}?on_conflict=${conflict}`, {
    body: rows,
    prefer: opts.skipExisting
      ? 'resolution=ignore-duplicates,return=minimal'
      : 'resolution=merge-duplicates,return=minimal'
  });
}

const patch = (table, id, row) =>
  request('PATCH', `${table}?id=eq.${encodeURIComponent(id)}`, { body: row, prefer: 'return=minimal' });

const remove = (table, id) =>
  request('DELETE', `${table}?id=eq.${encodeURIComponent(id)}`, { prefer: 'return=minimal' });

async function assertSchema() {
  try {
    await request('GET', 'orbit_tools?select=id&limit=1');
  } catch (err) {
    if (err.status === 404 || err.code === 'PGRST205' || err.code === '42P01') {
      throw new Error('tables orbit_* are missing. Run supabase/schema.sql in the Supabase SQL Editor.');
    }
    throw err;
  }
}

module.exports = { init, configured, hasServiceRole, select, upsert, patch, remove, assertSchema };
