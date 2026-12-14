'use strict';

/**
 * Tiny .env reader. No dependencies.
 * Values already set in the real environment win over the file.
 */

const fs = require('node:fs');

function load(file) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return {};
  }
  const found = {};
  for (const line of text.split(/\r?\n/)) {
    if (!line || /^\s*#/.test(line)) continue;
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length > 1) ||
      (value.startsWith("'") && value.endsWith("'") && value.length > 1)
    ) {
      value = value.slice(1, -1);
    }
    found[match[1]] = value;
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
  return found;
}

module.exports = { load };
