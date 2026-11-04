/**
 * @fileoverview Shared helpers for the test suite: loading the CommonJS build of a module.
 *
 * `npm test` (scripts/test.mjs) compiles `src/` into `.test-build/` before running the
 * suite, so `load('lib/slots')` returns what `src/lib/slots.ts` exports.
 */

const { join } = require('node:path');

/** The user's zone in production; most date tests run in it. */
const MADRID = 'Europe/Madrid';

/**
 * Loads a compiled module by its path under `src/`, without the extension.
 *
 * @param {string} path - The module path relative to `src/` ('lib/slots').
 * @return {Object} The module's exports.
 */
function load(path) {
  return require(join(__dirname, '..', '.test-build', `${path}.js`));
}

module.exports = { MADRID, load };
