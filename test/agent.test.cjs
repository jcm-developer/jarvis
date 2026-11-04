/**
 * @fileoverview The agent loop (`runAgent` in src/agent.ts) with a fake model, fake tools
 * and doubles for identity, history and the context loaders. It pins the behaviours of
 * the confirmation step and of edited messages (docs/architecture.md, Confirmations).
 *
 * The doubles are installed by replacing exports on the CommonJS build: the compiled code
 * calls `(0, module_1.fn)(...)`, so a replaced export is what it reaches. Each test file
 * runs in its own process, so this does not leak into the rest of the suite.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers.cjs');

const llm = load('llm/index');
const identity = load('db/identity');
const messages = load('db/messages');
const memory = load('tools/memory');
const projects = load('tools/projects');
const people = load('tools/people');
const registry = load('tools/registry');
const pending = load('tools/pending');
const logs = load('db/logs');
const { Deadline } = load('lib/deadline');

/** What the doubles saw during one run. */
let seen;

identity.resolveIdentity = async () => ({ userId: 'u', conversationId: 'c', timezone: 'Europe/Madrid' });
messages.loadHistory = async () => [];
messages.saveTurns = async (_db, _conversation, turns) => {
  seen.saved.push(turns);
};
memory.loadMemories = async () => ({ memories: [], more: false });
projects.loadActiveProjects = async () => [];
people.loadPeople = async () => [];
logs.logToolCall = async () => {};
pending.savePending = async (_env, _chat, action) => {
  seen.pending = action;
  return 'token';
};

const TOOLS = {
  create_task: {
    mutates: true,
    requiresConfirmation: false,
    handler: async (args) => ({ ok: true, data: { title: args.title, due: '5 de noviembre a las 10:00' } }),
  },
  list_events: { mutates: false, requiresConfirmation: false, handler: async () => ({ ok: true, data: { events: [] } }) },
  update_task: { mutates: true, requiresConfirmation: false, handler: async () => ({ ok: true, data: { title: 't' } }) },
  delete_event: {
    mutates: true,
    requiresConfirmation: true,
    confirmationPrompt: async () => '¿Borro la cita "Dentista"?',
    handler: async () => ({ ok: true, data: {} }),
  },
};
registry.toolSchemas = () => [];
registry.getTool = (name) =>
  TOOLS[name] && {
    name,
    ...TOOLS[name],
    handler: async (args, ctx) => {
      seen.executed.push(name);
      seen.userMessage = ctx.userMessage;
      return TOOLS[name].handler(args, ctx);
    },
  };

/** The model's scripted answers, consumed in order. */
let script = [];
llm.createProvider = () => ({
  name: 'fake',
  model: 'fake',
  supportsImages: false,
  chat: async (wire, _tools, options) => {
    seen.modelInputs.push(wire[wire.length - 1]);
    seen.options.push(options ?? {});
    const next = script.shift();
    return typeof next === 'function' ? next(options ?? {}) : next;
  },
});

const { runAgent } = load('agent');

const call = (id, name, args) => ({ id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
const reply = (calls, content = null) => ({
  content,
  toolCalls: calls,
  finishReason: calls.length > 0 ? 'tool_calls' : 'stop',
  usage: { promptTokens: 0, completionTokens: 0 },
});

/**
 * Runs one turn with a fresh record of what the doubles saw.
 *
 * @param {Object[]} answers - The model's answers for this turn, in order.
 * @param {Object} [input] - Overrides for the agent input.
 * @return {Promise<Object>} The agent result.
 */
async function turn(answers, input = {}) {
  seen = { saved: [], pending: null, executed: [], modelInputs: [], options: [], userMessage: null };
  script = answers;
  return runAgent(
    { chatId: 1, from: { id: 1 }, text: 'borra la cita del dentista y apúntame comprar pan', ...input },
    {
      env: { SUPABASE_URL: 'http://db', SUPABASE_SERVICE_ROLE_KEY: 'key' },
      config: { maxAgentIterations: 3, historyWindow: 20, defaultTimezone: 'Europe/Madrid', eventAlertMinutes: 15 },
      deadline: Deadline.in(25_000),
      channel: 'telegram',
    },
  );
}

// The loop logs every model call as JSON; keep the test output readable.
console.info = () => {};

test('a mixed response runs the ordinary call, asks only about the delete, and saves the write', async () => {
  const result = await turn([
    reply([call('a', 'create_task', { title: 'Comprar pan' }), call('b', 'delete_event', { event_id: 'e1' })]),
  ]);
  assert.equal(result.kind, 'confirm');
  assert.equal(result.text, 'Hecho: Comprar pan, 5 de noviembre a las 10:00.\n\n¿Borro la cita "Dentista"?');
  assert.deepEqual(seen.executed, ['create_task']);
  assert.deepEqual(seen.pending.calls, [{ toolName: 'delete_event', args: { event_id: 'e1' } }]);
  const roles = seen.saved[0].map((t) => t.role + (t.toolCalls ? `[${t.toolCalls.map((c) => c.name)}]` : ''));
  assert.deepEqual(roles, ['user', 'assistant[create_task]', 'tool', 'assistant']);
});

test('a delete alone asks and persists nothing', async () => {
  const result = await turn([reply([call('b', 'delete_event', { event_id: 'e1' })])]);
  assert.equal(result.text, '¿Borro la cita "Dentista"?');
  assert.equal(seen.saved.length, 0);
  assert.deepEqual(seen.executed, []);
});

test('reads alongside a delete run, but write nothing and persist nothing', async () => {
  const result = await turn([reply([call('c', 'list_events', {}), call('b', 'delete_event', { event_id: 'e1' })])]);
  assert.equal(result.text, '¿Borro la cita "Dentista"?');
  assert.deepEqual(seen.executed, ['list_events']);
  assert.equal(seen.saved.length, 0);
});

test('invalid JSON on a confirmable call goes back to the model, which retries', async () => {
  const result = await turn([
    reply([call('b', 'delete_event', '{bad json'), call('c', 'list_events', {})]),
    reply([call('d', 'delete_event', { event_id: 'e1' })]),
  ]);
  assert.equal(result.kind, 'confirm');
  assert.deepEqual(seen.executed, [], 'nothing runs from the malformed response');
  assert.deepEqual(seen.pending.calls, [{ toolName: 'delete_event', args: { event_id: 'e1' } }]);
  assert.equal(seen.modelInputs.length, 2, 'the model was asked a second time');
  assert.equal(seen.modelInputs[1].role, 'tool');
});

test('an edited message reaches the model marked, while tools read the raw text', async () => {
  await turn([reply([call('a', 'update_task', {})]), reply([], 'Cambiado a las 6.')], {
    text: 'llamar a David mañana a las 6',
    edited: true,
  });
  assert.equal(seen.modelInputs[0].content, '[editado] llamar a David mañana a las 6');
  assert.equal(seen.userMessage, 'llamar a David mañana a las 6');
  assert.equal(seen.saved[0][0].content, '[editado] llamar a David mañana a las 6');
});

test('the last round may not call tools, so lookups never end in "me he liado"', async () => {
  // A model that would keep searching forever, and answers only when it may not call tools.
  const searchOrAnswer = (options) =>
    options.toolChoice === 'none'
      ? reply([], 'No lo tenía apuntado, pero ya sé que María es tu novia.')
      : reply([call(`s${seen.options.length}`, 'list_events', {})]);
  const result = await turn([searchOrAnswer, searchOrAnswer, searchOrAnswer], {
    text: '¿Te acuerdas de mi novia María?',
  });
  assert.equal(result.kind, 'text');
  assert.equal(result.text, 'No lo tenía apuntado, pero ya sé que María es tu novia.');
  assert.deepEqual(seen.options.map((o) => o.toolChoice ?? 'auto'), ['auto', 'auto', 'none']);
  assert.equal(seen.saved.length, 1, 'the answered turn is persisted');
});
