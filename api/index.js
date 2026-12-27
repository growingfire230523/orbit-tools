'use strict';

/**
 * Vercel function entry point.
 * A rewrite sends dynamic requests here, so req.url is not the browser path.
 * The rewrite copies the real path into __orbit_path.
 * Vercel also puts it in the x-matched-path header. Try both, then fall back.
 */

const handler = require('../server');

function realUrl(req) {
  const current = req.url || '/';
  const qAt = current.indexOf('?');
  let extra = '';
  if (qAt !== -1) {
    const params = new URLSearchParams(current.slice(qAt + 1));
    const captured = params.get('__orbit_path');
    params.delete('__orbit_path');
    const rest = params.toString();
    if (captured !== null) {
      const path = captured.startsWith('/') ? captured : '/' + captured;
      return path + (rest ? '?' + rest : '');
    }
    extra = rest ? '?' + rest : '';
  }
  const matched = req.headers['x-matched-path'];
  if (
    typeof matched === 'string' &&
    matched.startsWith('/') &&
    matched !== '/api/index' &&
    matched !== '/api/index.js'
  ) {
    const mq = matched.indexOf('?');
    return mq === -1 ? matched + extra : matched.slice(0, mq) + extra;
  }
  return current;
}

module.exports = (req, res) => {
  // TEMP probe: shows what this function receives, then goes away.
  if ((req.url || '').includes('__orbit_debug') || req.headers['x-orbit-debug']) {
    const body = JSON.stringify({
      probe: 'orbit-debug-2',
      url: req.url,
      real: realUrl(req),
      matched: req.headers['x-matched-path'] || null,
      headers: req.headers
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(body);
    return;
  }
  req.url = realUrl(req);
  return handler(req, res);
};
