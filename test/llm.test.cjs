/**
 * @fileoverview The OpenAI-compatible adapter (src/llm/providers/openai-compatible.ts):
 * what travels on the wire, checked against a fake `fetch`.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const { OpenAICompatibleProvider } = load('llm/providers/openai-compatible');

const TOOL = { name: 'list_events', description: 'x', parameters: { type: 'object', properties: {} } };

/**
 * Sends one chat through the adapter and returns the request body it posted.
 *
 * @param {Object} [options] - The chat options.
 * @return {Promise<Object>} The parsed request body.
 */
async function sentBody(options) {
  let body;
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body);
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }));
  };
  const provider = new OpenAICompatibleProvider({ name: 't', baseUrl: 'http://llm', apiKey: 'k', model: 'm' });
  await provider.chat([{ role: 'user', content: 'hola' }], [TOOL], options);
  return body;
}

test('tools go with tool_choice auto by default, and none keeps them listed but forbidden', async () => {
  assert.equal((await sentBody()).tool_choice, 'auto');
  const last = await sentBody({ toolChoice: 'none' });
  assert.equal(last.tool_choice, 'none');
  assert.equal(last.tools.length, 1, 'the tools stay in the request');
});
