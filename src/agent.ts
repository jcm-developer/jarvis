import type { Config } from './config';
import type { Principal } from './core/principal';
import { Db } from './db/client';
import { resolveIdentity } from './db/identity';
import { logToolCall } from './db/logs';
import type { StoredTurn } from './db/messages';
import { clearHistory, loadHistory, saveTurns, toLLMMessages, toolTurn } from './db/messages';
import type { Deadline } from './lib/deadline';
import { DeadlineExceededError } from './lib/deadline';
import { createProvider } from './llm';
import type { LLMMessage, ToolCall } from './llm/provider';
import { LLMError } from './llm/provider';
import { buildSystemPrompt } from './prompts/system';
import { searchConfigured } from './search';
import { loadMemories } from './tools/memory';
import { loadPeople } from './tools/people';
import { loadActiveProjects } from './tools/projects';
import type { PendingAction } from './tools/pending';
import { savePending } from './tools/pending';
import { getTool, toolSchemas } from './tools/registry';
import { applySnooze } from './tools/snooze';
import type { ToolContext, ToolResult } from './tools/types';
import { ToolValidationError } from './tools/types';
import type { Channel, Env } from './types';

/**
 * A photo attached to the message.
 *
 * The bytes live for exactly one request: what gets persisted is `ref`, the Telegram
 * file id. Storing the base64 in `messages` would put one photo's worth of tokens into
 * every following turn and fill the history window on its own.
 */
export interface AgentImage {
  mimeType: string;
  data: ArrayBuffer;
  /** Telegram's file_id, so an odd reading can be traced back to the actual photo. */
  ref: string;
}

/** One incoming message, already converted from whatever channel it arrived on. */
export interface AgentInput {
  chatId: number;
  from: Principal | undefined;
  /** What the user wrote. A photo's caption counts, and may be empty. */
  text: string;
  /** 'text' by default. Stored in the history for debugging audio and photos. */
  source?: 'text' | 'voice' | 'photo';
  /** What the STT returned, when the message came from audio. */
  transcriptRaw?: string;
  /**
   * Whether this is an edit of a message already handled. The model and the history see
   * it marked (see `editedLabel`); the date guardrails keep reading the raw text.
   */
  edited?: boolean;
  image?: AgentImage;
}

/** The environment, configuration, time budget and channel a turn runs with. */
export interface AgentDeps {
  env: Env;
  config: Config;
  deadline: Deadline;
  /**
   * Which surface the turn arrived through.
   *
   * It is in the deps and not in the input because it is a property of the transport, not
   * of the message: the same is true of a button press, where there is no input at all.
   * It decides two things and no more (which tools are offered and how the prompt opens),
   * so both channels keep sharing one conversation, one history and one set of rules.
   */
  channel: Channel;
}

/** Margin reserved for sending the reply before we get cut off. */
const MIN_ROOM_FOR_CALL_MS = 4_000;
const MAX_LLM_CALL_MS = 15_000;

/** What a turn produces: a reply to send, or a question with confirmation buttons. */
export type AgentResult =
  | { kind: 'text'; text: string }
  /** One or more destructive actions are waiting for confirmation. */
  | { kind: 'confirm'; text: string; token: string };

/** The Supabase secrets are not set, so nothing that needs the database can run. */
export class ConfigMissingError extends Error {}

/**
 * Runs one turn of the agent loop: model call, tools, and again until there is a reply.
 *
 * @param input - The user's message, with its source and any photo.
 * @param deps - The environment, config, time budget and channel.
 * @return The reply, or a confirmation request when an action needs the user's yes.
 * @throws DeadlineExceededError When there is no time left for another model call.
 */
export async function runAgent(input: AgentInput, deps: AgentDeps): Promise<AgentResult> {
  const { env, config, deadline } = deps;
  const db = createDb(env);

  const identity = await resolveIdentity(env, db, input.from, input.chatId, config.defaultTimezone);
  // Two independent queries: in parallel they cost whatever the slower one costs.
  const [history, memories, projects, people] = await Promise.all([
    loadHistory(db, identity.conversationId, config.historyWindow),
    loadMemories(db, identity.userId),
    // Third query, and it is worth one: what it loads goes into every message, so
    // fetching it on demand would mean a round trip the model has to decide to spend,
    // for the thing it is least likely to know it needs (phase 26).
    loadActiveProjects(db, identity.userId),
    // And a fourth, for the same reason as the projects: a name comes up in the middle of
    // something else (phase 27). It never throws, so a missing table costs only this.
    loadPeople(db, identity.userId),
  ]);

  const toolCtx: ToolContext = {
    userId: identity.userId,
    conversationId: identity.conversationId,
    timezone: identity.timezone,
    chatId: input.chatId,
    channel: deps.channel,
    db,
    env,
    config,
    deadline,
    userMessage: input.text,
  };

  // New turns from this interaction. They are persisted in one go at the end, not as
  // they happen: a half-saved turn (an assistant with tool_calls but without their
  // results) is context the API rejects with a 400.
  // An edit is marked where the model reads it, so it corrects what it did for the
  // earlier version instead of doing it again: running an edited "a las 6" as a new
  // message used to leave the "a las 5" task in place and add a second one.
  const shownText = input.edited ? editedLabel(input.text) : input.text;

  const newTurns: StoredTurn[] = [
    {
      role: 'user',
      // With a photo the stored text carries a marker. Without it the caption would be
      // read back on the following turns as though it had arrived on its own, and the
      // model would have no idea where the three tasks it created came from.
      content: input.image ? photoLabel(shownText) : shownText,
      source: input.source ?? 'text',
      ...(input.transcriptRaw ? { transcriptRaw: input.transcriptRaw } : {}),
      ...(input.image ? { attachmentRef: input.image.ref } : {}),
    },
  ];

  const provider = createProvider(env, config);

  const messages: LLMMessage[] = [
    {
      role: 'system',
      content: buildSystemPrompt({
        timezone: identity.timezone,
        now: new Date(),
        memories: memories.memories.map((memory) => ({
          key: memory.key,
          value: memory.value,
          updatedAt: memory.updated_at,
        })),
        moreMemories: memories.more,
        projects: projects.map((project) => ({
          name: project.name,
          description: project.description,
        })),
        people: people.map((person) => ({
          name: person.name,
          aliases: person.aliases ?? [],
          relation: person.relation,
        })),
        // Asked of the provider that is going to answer, not of the config: the list of
        // limits must not promise what this model cannot do, and with a text-only one the
        // prompt has to keep saying it cannot see photos.
        canSeeImages: provider.supportsImages,
        // Same idea, read from the config: with the job off the prompt has to go back to
        // saying that the calendar's own app is the one that warns him.
        eventAlertMinutes: config.eventAlertMinutes,
        // And the same again for search: with no key the tool is not even offered
        // (`toolSchemas`), so the prompt has to go back to saying it cannot search.
        // Both readings come from the same place or they drift apart.
        canSearchWeb: searchConfigured(env),
        // And the fourth of the family, this one not constant for the deployment: the
        // prompt opens by saying where the conversation is happening, and on the voice
        // page that sentence was a lie the model then defended out loud.
        channel: deps.channel,
      }),
    },
    ...toLLMMessages(history),
    {
      role: 'user',
      content: shownText || null,
      // How the photo is written on the wire is the adapter's business (src/llm): from
      // here it is bytes with a mime type.
      ...(input.image
        ? { images: [{ mimeType: input.image.mimeType, data: input.image.data }] }
        : {}),
    },
  ];

  const schemas = toolSchemas(env, deps.channel);

  for (let iteration = 1; iteration <= config.maxAgentIterations; iteration++) {
    // Before starting another round, check there is time. Launching it knowing it does
    // not fit guarantees exactly the silence we are trying to avoid.
    if (!deadline.hasRoomFor(MIN_ROOM_FOR_CALL_MS)) {
      throw new DeadlineExceededError();
    }

    const started = Date.now();
    // The last round may not call tools. In production there are three, and a model that
    // spent them all searching ("novia, pareja...") ended in "me he liado", throwing away
    // what it had found; now the last one has to answer with it.
    const lastRound = iteration === config.maxAgentIterations;
    const response = await provider.chat(messages, schemas, {
      timeoutMs: deadline.budgetFor(MAX_LLM_CALL_MS),
      toolChoice: lastRound ? 'none' : 'auto',
    });

    console.info(
      JSON.stringify({
        event: 'llm_call',
        iteration,
        provider: provider.name,
        model: provider.model,
        finish: response.finishReason,
        tool_calls: response.toolCalls.map((call) => call.name),
        prompt_tokens: response.usage.promptTokens,
        completion_tokens: response.usage.completionTokens,
        duration_ms: Date.now() - started,
      }),
    );

    if (response.finishReason !== 'tool_calls' || response.toolCalls.length === 0) {
      const reply = response.content?.trim();
      if (!reply) {
        throw new LLMError('malformed', 'el modelo devolvió una respuesta vacía');
      }
      newTurns.push({ role: 'assistant', content: reply });
      await saveTurns(db, identity.conversationId, newTurns);
      return { kind: 'text', text: reply };
    }

    const assistantTurn: StoredTurn = {
      role: 'assistant',
      content: response.content,
      toolCalls: response.toolCalls,
    };
    messages.push({ role: 'assistant', content: response.content, toolCalls: response.toolCalls });

    // Destructive calls are grouped and asked about at once. Asking one at a time turns
    // "delete them all" into an absurd chain of dialogues.
    //
    // With a photo, EVERYTHING that writes waits for the same button, destructive or
    // not. Two reasons that compound: a photo with five things in it fires five calls in
    // one turn, and there is no user text for the date corrector (see docs/domains/dates.md)
    // to hold on to (the same hole as the confirmation-button path), so the day the model
    // reads off a poster goes in uncorrected. One question before writing is slower, and it is what
    // stops five badly dated rows landing at once.
    const confirmable = response.toolCalls.filter((call) => {
      const tool = getTool(call.name);
      if (!tool) return false;
      return tool.requiresConfirmation || (input.image !== undefined && tool.mutates);
    });

    if (confirmable.length > 0) {
      // Invalid JSON on a call that would wait for the button goes back to the model like
      // any other tool error. It used to reach savePending unguarded, and the user got a
      // generic failure for something the model fixes on its own in one more round. Every
      // call of the response needs a result, so the valid ones are sent back unrun.
      const parsed = confirmable.map((call) => ({ call, args: tryParseArguments(call) }));
      if (parsed.some((entry) => entry.args === null)) {
        newTurns.push(assistantTurn);
        for (const call of response.toolCalls) {
          const result: ToolResult = {
            ok: false,
            error: parsed.some((entry) => entry.call === call && entry.args === null)
              ? INVALID_ARGUMENTS_ERROR
              : 'No se ha ejecutado porque otra llamada de la misma respuesta venía mal. ' +
                'Vuelve a mandarlas todas.',
          };
          messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(result) });
          newTurns.push(toolTurn(call.id, result));
        }
        continue;
      }

      // The ordinary calls of the same response run now; only the confirmable ones wait.
      // They used to be dropped: "borra la cita y apúntame comprar pan" asked about the
      // deletion and silently lost the errand.
      const summary = await runAlongsideConfirmation(
        response.toolCalls.filter((call) => !confirmable.includes(call)),
        response.content,
        toolCtx,
        newTurns,
      );
      // Persisted only when something was written: the history then says what was done,
      // so the model does not repeat it. A confirmation alone still writes nothing, since
      // until the person says yes nothing has happened that the model should remember.
      if (summary) await saveTurns(db, identity.conversationId, newTurns);

      const question = await buildConfirmationPrompt(
        confirmable,
        toolCtx,
        input.image !== undefined,
      );
      const prompt = summary ? `${summary}\n\n${question}` : question;
      const token = await savePending(env, input.chatId, {
        calls: parsed.map(({ call, args }) => ({ toolName: call.name, args: args ?? {} })),
        prompt,
        // The caption travels with the pending action so the corrector still has it when
        // the button gets pressed. Without it the guardrails would see an empty message,
        // and a "pásalo al jueves" written under the photo would be lost between the
        // question and the answer.
        userMessage: input.text,
      });
      return { kind: 'confirm', text: prompt, token };
    }

    newTurns.push(assistantTurn);

    for (const call of response.toolCalls) {
      const result = await executeTool(call, toolCtx);
      messages.push({ role: 'tool', toolCallId: call.id, content: JSON.stringify(result) });
      newTurns.push(toolTurn(call.id, result));
    }
  }

  // The iterations ran out. Without this cut-off, a confused model chains calls until it
  // burns the day's quota in a single conversation.
  console.warn(`agente agotó las ${config.maxAgentIterations} iteraciones`);
  return {
    kind: 'text',
    text: 'Me he liado dando vueltas y no he llegado a una respuesta. Prueba a pedírmelo de otra forma.',
  };
}

/**
 * Words the question shown above the confirm and cancel buttons.
 *
 * @param calls - The tool calls waiting for confirmation.
 * @param ctx - The tool context, for prompt builders that look rows up.
 * @param [fromPhoto=false] - Whether the calls came from a photo, which changes the heading.
 * @return The question, one line per action when there are several.
 */
async function buildConfirmationPrompt(
  calls: ToolCall[],
  ctx: ToolContext,
  fromPhoto = false,
): Promise<string> {
  const lines = await Promise.all(
    calls.map(async (call) => {
      const tool = getTool(call.name);
      if (!tool?.confirmationPrompt) return `Ejecutar "${call.name}"`;
      try {
        return await tool.confirmationPrompt(parseArguments(call), ctx);
      } catch (error) {
        // Wording the question is not worth the turn. A prompt builder validates the
        // model's arguments to word itself, and a throw here would leave the user with
        // an internal error instead of a button on an action that may well be fine.
        console.warn(`no se pudo redactar la confirmación de ${call.name}:`, error);
        return `Ejecutar "${call.name}"`;
      }
    }),
  );

  if (lines.length === 1) return lines[0]!;

  // The heading says where this came from. On a photo the list IS the summary of what
  // was understood, and the point of the phase is that the user reads it before
  // anything gets written.
  const heading = fromPhoto ? 'De la foto saco esto:' : 'Son varias cosas, ¿las hago?';
  return [heading, '', ...lines.map((line) => `• ${line}`)].join('\n');
}

/**
 * Builds what the history keeps of a photo message.
 *
 * The bytes never get here (that is the point), so the marker is what tells the model, on
 * the following turns, that there was an image and that the caption belonged to it.
 *
 * @param caption - The photo's caption, possibly empty.
 * @return The caption with a "[foto]" marker in front.
 */
function photoLabel(caption: string): string {
  return caption ? `[foto] ${caption}` : '[foto]';
}

/**
 * Marks the text of an edited message, the way the system prompt tells the model to read
 * it (an edit corrects what was done for the earlier version).
 *
 * @param text - The edited text, possibly empty.
 * @return The text with the marker in front.
 */
function editedLabel(text: string): string {
  return text ? `[editado] ${text}` : '[editado]';
}

/**
 * Forgets the recent conversation (/reset).
 *
 * Long-term memories are left alone: they are another table and another contract with the
 * user.
 *
 * @param input - The chat and sender, to resolve whose conversation it is.
 * @param input.chatId - The chat the command came from.
 * @param input.from - The sender, if known.
 * @param deps - The environment and config.
 */
export async function forgetConversation(
  input: { chatId: number; from: Principal | undefined },
  deps: AgentDeps,
): Promise<void> {
  const db = createDb(deps.env);
  const identity = await resolveIdentity(
    deps.env,
    db,
    input.from,
    input.chatId,
    deps.config.defaultTimezone,
  );
  await clearHistory(db, identity.conversationId);
}

/**
 * Postpones an alert from the button on the alert itself.
 *
 * It sits next to `executeConfirmed` because it is the same shape of thing: a button
 * press, no model involved, and the identity resolved from the actor (cached in KV, so it
 * is not a query per press). What it must NOT do is go through the agent: paying for a
 * model call to move a date by ten minutes is exactly what the button is for.
 *
 * @param input - Who pressed the button and what it asked for.
 * @param input.chatId - The chat the button was in.
 * @param input.from - The sender, if known.
 * @param input.taskId - The task whose alert is being postponed.
 * @param input.code - The snooze option encoded in the button.
 * @param deps - The environment and config.
 * @return The confirmation text to send back, in Spanish.
 */
export async function snoozeReminder(
  input: { chatId: number; from: Principal | undefined; taskId: string; code: string },
  deps: AgentDeps,
): Promise<string> {
  const db = createDb(deps.env);
  const identity = await resolveIdentity(
    deps.env,
    db,
    input.from,
    input.chatId,
    deps.config.defaultTimezone,
  );

  return applySnooze({
    db,
    userId: identity.userId,
    conversationId: identity.conversationId,
    taskId: input.taskId,
    code: input.code,
    now: new Date(),
    timezone: identity.timezone,
  });
}

/**
 * Runs the actions the user has already confirmed.
 *
 * @param action - The pending action saved when the question was asked.
 * @param input - The chat and sender of the button press.
 * @param input.chatId - The chat the button was in.
 * @param input.from - The sender, if known.
 * @param deps - The environment, config, time budget and channel.
 * @return The outcome to send back, stating what was stored and any failure.
 */
export async function executeConfirmed(
  action: PendingAction,
  input: { chatId: number; from: Principal | undefined },
  deps: AgentDeps,
): Promise<string> {
  const calls = action.calls;
  const db = createDb(deps.env);
  const identity = await resolveIdentity(
    deps.env,
    db,
    input.from,
    input.chatId,
    deps.config.defaultTimezone,
  );
  const ctx: ToolContext = {
    userId: identity.userId,
    conversationId: identity.conversationId,
    timezone: identity.timezone,
    chatId: input.chatId,
    channel: deps.channel,
    db,
    env: deps.env,
    config: deps.config,
    deadline: deps.deadline,
    // Normally empty: pressing a button carries no new text. A photo's caption is the
    // exception and travels with the pending action, so the date guardrails see exactly
    // the same message they saw when the question was worded.
    userMessage: action.userMessage ?? '',
  };

  const failures: string[] = [];
  const stored: string[] = [];
  let done = 0;

  for (const call of calls) {
    const result = await executeTool(
      { id: 'confirmed', name: call.toolName, arguments: JSON.stringify(call.args) },
      ctx,
    );
    if (result.ok) {
      done++;
      const line = describeStored(result.data);
      if (line) stored.push(line);
    } else {
      failures.push(result.error);
    }
  }

  if (failures.length === 0) {
    // Deletions say so and nothing else: naming what has just stopped existing reads
    // like an offer to undo it, and there is none.
    if (calls.every((call) => call.toolName.startsWith('delete_'))) {
      return done === 1 ? 'Hecho, borrado.' : `Hecho, ${done} borradas.`;
    }
    // Everything else states the date it stored. Same rule the prompt puts on the model
    // (see docs/domains/dates.md): what the user reads back is their chance to catch a
    // wrong day, and on this path there is no model reply to carry it.
    if (stored.length === 0) return 'Hecho.';
    if (stored.length === 1) return `Hecho: ${stored[0]}`;
    return ['Hecho:', '', ...stored.map((line) => `- ${line}`)].join('\n');
  }
  if (done === 0) {
    return `No he podido: ${failures[0]}`;
  }
  return `He completado ${done}, pero ${failures.length} han fallado: ${failures[0]}`;
}

/**
 * Builds one line naming what a tool has just written, read off its own result.
 *
 * It leans on the shape the handlers already return (`title` plus a Spanish date in
 * `when` or `due`) instead of a per-tool description: those fields exist precisely so
 * the model can repeat the date in its reply, and here they serve the same purpose with
 * no model in the middle.
 *
 * @param data - The `data` of a successful tool result.
 * @return The line, or null when the result has nothing worth naming.
 */
function describeStored(data: unknown): string | null {
  if (typeof data !== 'object' || data === null) return null;
  const row = data as Record<string, unknown>;

  // Tasks, events and books carry a `title`; projects and people a `name`.
  const title =
    typeof row['title'] === 'string'
      ? row['title']
      : typeof row['name'] === 'string'
        ? row['name']
        : null;
  if (title === null) {
    // remember() returns key and value, no title.
    const key = typeof row['key'] === 'string' ? row['key'] : null;
    const value = typeof row['value'] === 'string' ? row['value'] : null;
    return key && value ? `${key}: ${value}` : null;
  }

  const when =
    typeof row['when'] === 'string'
      ? row['when']
      : typeof row['due'] === 'string'
        ? row['due']
        : typeof row['remind'] === 'string'
          ? row['remind']
          : null;

  return when ? `${title}, ${when}` : title;
}

/**
 * Runs one tool call and logs it, turning any error into a result for the model.
 *
 * @param call - The call the model made.
 * @param ctx - The tool context.
 * @return The tool's result; never throws for a tool failure.
 */
async function executeTool(call: ToolCall, ctx: ToolContext): Promise<ToolResult> {
  const tool = getTool(call.name);
  if (!tool) {
    return { ok: false, error: `La herramienta "${call.name}" no existe.` };
  }

  const started = Date.now();
  let result: ToolResult;
  let args: Record<string, unknown> = {};

  try {
    args = parseArguments(call);
    result = await tool.handler(args, ctx);
  } catch (error) {
    // Errors go back to the model as a result, not as an exception: that way it can
    // correct itself on the next iteration instead of breaking the conversation.
    const message =
      error instanceof ToolValidationError
        ? error.message
        : error instanceof Error
          ? error.message
          : String(error);
    result = { ok: false, error: message };
    console.error(`tool_error ${call.name}:`, message);
  }

  await logToolCall(ctx.db, {
    conversationId: ctx.conversationId,
    toolName: call.name,
    args,
    result: result.ok ? result.data : null,
    success: result.ok,
    ...(result.ok ? {} : { error: result.error }),
    durationMs: Date.now() - started,
  });

  return result;
}

/**
 * Parses a tool call's JSON arguments.
 *
 * Models emit invalid JSON now and then; it must not bring the turn down.
 *
 * @param call - The tool call.
 * @return The arguments object, empty when there are none or they are not an object.
 * @throws ToolValidationError When the arguments are not valid JSON, so the model retries.
 */
function parseArguments(call: ToolCall): Record<string, unknown> {
  const args = tryParseArguments(call);
  if (args === null) throw new ToolValidationError(INVALID_ARGUMENTS_ERROR);
  return args;
}

/** What the model reads when its arguments were not valid JSON. */
const INVALID_ARGUMENTS_ERROR =
  'Los argumentos no eran JSON válido. Vuelve a llamar a la herramienta.';

/**
 * Parses a tool call's JSON arguments without throwing.
 *
 * @param call - The tool call.
 * @return The arguments object (empty when there are none or they are not an object), or
 *     null when they are not valid JSON.
 */
function tryParseArguments(call: ToolCall): Record<string, unknown> | null {
  if (!call.arguments.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(call.arguments);
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return null;
  }
}

/**
 * Runs the ordinary calls of a response that also holds confirmable ones, and words what
 * they wrote.
 *
 * The calls and their results are appended to `turns`, followed by the summary as an
 * assistant turn, so the history that gets saved is a complete exchange: the next message
 * sees that the errand was already written down. Reads run too (their results are part of
 * that exchange) but are not named in the summary.
 *
 * @param calls - The non-confirmable calls of the response, in order.
 * @param content - The assistant's text that came with the calls, if any.
 * @param ctx - The tool context.
 * @param turns - The turns of this interaction, appended to in place.
 * @return The Spanish line saying what was done or failed, or null when nothing was written.
 */
async function runAlongsideConfirmation(
  calls: ToolCall[],
  content: string | null,
  ctx: ToolContext,
  turns: StoredTurn[],
): Promise<string | null> {
  if (calls.length === 0) return null;

  const results: StoredTurn[] = [];
  const stored: string[] = [];
  const failures: string[] = [];
  let wrote = 0;

  for (const call of calls) {
    const result = await executeTool(call, ctx);
    results.push(toolTurn(call.id, result));
    if (!getTool(call.name)?.mutates) continue;
    if (result.ok) {
      wrote++;
      const line = describeStored(result.data);
      if (line) stored.push(line);
    } else {
      failures.push(result.error);
    }
  }

  if (wrote === 0 && failures.length === 0) return null;

  const lines: string[] = [];
  if (stored.length === 1) lines.push(`Hecho: ${stored[0]}.`);
  else if (stored.length > 1) lines.push(['Hecho:', ...stored.map((line) => `- ${line}`)].join('\n'));
  else if (wrote > 0) lines.push('Lo demás ya está hecho.');
  if (failures.length > 0) lines.push(`No he podido con una parte: ${failures[0]}`);
  const summary = lines.join('\n');

  turns.push({ role: 'assistant', content, toolCalls: calls }, ...results, {
    role: 'assistant',
    content: summary,
  });
  return summary;
}

/**
 * Creates the Supabase client from the Worker's secrets.
 *
 * The cron uses it too: the secrets check lives in exactly one place.
 *
 * @param env - The Worker environment.
 * @return The database client.
 * @throws ConfigMissingError When the Supabase secrets are not set.
 */
export function createDb(env: Env): Db {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new ConfigMissingError('Faltan los secrets SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY.');
  }
  return new Db(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
}
