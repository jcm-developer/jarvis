import type { LLMMessage, ToolCall } from '../llm/provider';
import type { Db } from './client';
import type { MessageRow } from './types';

/**
 * @fileoverview Conversation history, in the `messages` table.
 *
 * It stores the COMPLETE sequence of the turn, tool calls and their results included.
 * Storing only the visible text looked sufficient and was not: the model lost track of
 * what it had already done and repeated actions: it created the same task twice when
 * the user mentioned it again on the following turn (see docs/database.md).
 *
 * This used to live in KV with a 7-day TTL. It moved here for two reasons: Cloudflare's
 * free plan allows 1,000 KV writes a day and one per message ate the budget, and the
 * history was the only thing left outside the database, so there was no way to read a
 * past conversation other than through the logs.
 */

/** Tool results can be long; the summary is enough for the history. */
const MAX_TOOL_CONTENT = 600;

/** One message of the history, in the shape the agent loop reads and writes. */
export interface StoredTurn {
  role: 'user' | 'assistant' | 'tool';
  content: string | null;
  toolCalls?: ToolCall[];
  toolCallId?: string;
  /** Only on role='user': where the message came from. */
  source?: 'text' | 'voice' | 'photo';
  /** Only on audio: what the STT returned, for debugging odd transcriptions. */
  transcriptRaw?: string;
  /**
   * Only on a photo: Telegram's file_id.
   *
   * The reference and never the image. A photo as base64 is hundreds of thousands of
   * characters, so a single one would fill the history window and travel again in the
   * prompt of every following message. With the id, the actual photo can still be
   * fetched when the agent reads something odd out of it, which is the only reason to
   * want it later.
   */
  attachmentRef?: string;
}

/**
 * Loads the N most recent messages, in chronological order and ready to replay.
 *
 * @param db - The database client.
 * @param conversationId - The conversation to read.
 * @param limit - How many rows to fetch before trimming to a valid start.
 * @return The turns, oldest first, starting at one the API accepts as an opener.
 */
export async function loadHistory(
  db: Db,
  conversationId: string,
  limit: number,
): Promise<StoredTurn[]> {
  // They are requested newest first because it is the only way to keep the tail
  // without fetching the whole conversation; the index is in exactly that order.
  const rows = await db.select<MessageRow>('messages', {
    columns: 'role,content,tool_calls,tool_call_id',
    filters: { conversation_id: `eq.${conversationId}` },
    order: 'created_at.desc',
    limit,
  });

  return trimToValidStart(rows.reverse().filter(isReplayable).map(toStoredTurn));
}

/**
 * Persists the turns of one interaction.
 *
 * It never throws: the user already has their answer, and losing one turn's history is
 * a minor failure next to swallowing the reply over a write error.
 *
 * @param db - The database client.
 * @param conversationId - The conversation the turns belong to.
 * @param turns - The turns in the order they happened.
 */
export async function saveTurns(
  db: Db,
  conversationId: string,
  turns: StoredTurn[],
): Promise<void> {
  if (turns.length === 0) return;

  // Explicit created_at, one millisecond per row.
  //
  // The column default is now(), which in Postgres is the same instant for every row of
  // an INSERT: reading them back ordered by date would return them in arbitrary order.
  // And a 'tool' message ahead of the call that produced it is not cosmetic disorder,
  // it is a 400 from the API that leaves the bot mute.
  const base = Date.now();

  // `attachment_ref` only travels when there is one, and then on every row of the batch.
  //
  // Two things at once. PostgREST rejects a bulk insert whose objects do not all carry
  // the same keys, so it cannot be added per row. And the column arrived with phase 10:
  // on a database where schema.sql has not been re-run, sending it fails the INSERT, and
  // this function swallows its errors (the user already has their answer), so the symptom
  // would be a conversation that silently stops being remembered. This way only the
  // photo turns are lost, which is the failure you can actually notice.
  const withAttachment = turns.some((turn) => turn.attachmentRef);

  try {
    await db.insertMany(
      'messages',
      turns.map((turn, index) => ({
        conversation_id: conversationId,
        role: turn.role,
        content: turn.content,
        tool_calls: turn.toolCalls ?? null,
        tool_call_id: turn.toolCallId ?? null,
        source: turn.source ?? 'text',
        transcript_raw: turn.transcriptRaw ?? null,
        ...(withAttachment ? { attachment_ref: turn.attachmentRef ?? null } : {}),
        created_at: new Date(base + index).toISOString(),
      })),
    );
  } catch (error) {
    console.error('no se pudo guardar el historial:', error);
  }
}

/**
 * Deletes the conversation (/reset).
 *
 * A real delete, not a cut-off marker: if the user asks to forget, it is forgotten. The
 * audit trail of what the agent *did* is not lost with this: it lives in
 * `tool_call_logs`, which is the table you go to when something looked off.
 *
 * @param db - The database client.
 * @param conversationId - The conversation to wipe.
 */
export async function clearHistory(db: Db, conversationId: string): Promise<void> {
  await db.delete('messages', { conversation_id: `eq.${conversationId}` }, { returning: 'minimal' });
}

/**
 * Converts the stored history into the shape the provider expects.
 *
 * @param turns - The stored turns, oldest first.
 * @return The same turns as provider messages.
 */
export function toLLMMessages(turns: StoredTurn[]): LLMMessage[] {
  return turns.map((turn) => {
    const message: LLMMessage = { role: turn.role, content: turn.content };
    if (turn.toolCalls?.length) message.toolCalls = turn.toolCalls;
    if (turn.toolCallId) message.toolCallId = turn.toolCallId;
    return message;
  });
}

/**
 * Builds the stored turn for a tool's result, cut to `MAX_TOOL_CONTENT` characters.
 *
 * @param toolCallId - The id of the call this result answers.
 * @param result - The tool's result, serialised as JSON.
 * @return A 'tool' turn ready to save.
 */
export function toolTurn(toolCallId: string, result: unknown): StoredTurn {
  return {
    role: 'tool',
    toolCallId,
    content: JSON.stringify(result).slice(0, MAX_TOOL_CONTENT),
  };
}

/**
 * Drops messages from the front until one that can open the context is reached.
 *
 * Mandatory, not cosmetic: the window can cut right between an assistant message with
 * tool_calls and its result, and the API rejects an orphan 'tool' with a 400 that would
 * leave the bot mute until a /reset.
 *
 * A 'user' or an 'assistant' without tool_calls will do. Accepting the second matters: a
 * turn with many tools can fill the whole window, and then there is no 'user' left to
 * find. Keeping the assistant's last reply is worse than the full history, but far
 * better than starting from scratch.
 *
 * @param turns - The loaded window, oldest first.
 * @return The window from its first valid opener, or empty when there is none.
 */
function trimToValidStart(turns: StoredTurn[]): StoredTurn[] {
  const start = turns.findIndex(
    (turn) => turn.role === 'user' || (turn.role === 'assistant' && !turn.toolCalls?.length),
  );
  return start === -1 ? [] : turns.slice(start);
}

/**
 * Checks whether a stored row belongs in the replayed history.
 *
 * The system prompt is built on every request; any stored rows are ignored.
 *
 * @param row - The stored message.
 * @return False for 'system' rows.
 */
function isReplayable(row: MessageRow): boolean {
  return row.role !== 'system';
}

function toStoredTurn(row: MessageRow): StoredTurn {
  const turn: StoredTurn = {
    role: row.role as StoredTurn['role'],
    content: row.content,
  };
  if (row.tool_calls?.length) turn.toolCalls = row.tool_calls;
  if (row.tool_call_id) turn.toolCallId = row.tool_call_id;
  return turn;
}
