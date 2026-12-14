'use strict';

/**
 * Vercel function entry point.
 * The whole app (API + static files) runs through the Node server in server.js.
 */

const { handler } = require('../server');

module.exports = (req, res) => handler(req, res);
