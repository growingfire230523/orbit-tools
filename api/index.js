'use strict';

/**
 * Vercel function entry point.
 * A rewrite sends every dynamic request here, so req.url is /api/index.
 * Vercel puts the path the browser asked for in the x-matched-path header.
 * Put that path back before the app routes the request.
 */

const handler = require('../server');

module.exports = (req, res) => {
  const matched = req.headers['x-matched-path'];
  if (
    typeof matched === 'string' &&
    matched.startsWith('/') &&
    matched !== '/api/index' &&
    matched !== '/api/index.js'
  ) {
    const current = req.url || '';
    const qAt = current.indexOf('?');
    const query = matched.includes('?') ? matched.slice(matched.indexOf('?')) : (qAt === -1 ? '' : current.slice(qAt));
    req.url = matched.split('?')[0] + query;
  }
  return handler(req, res);
};
