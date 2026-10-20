import { runAgent, executeConfirmed } from '../agent';
import type { Config } from '../config';
import type { Principal } from '../core/principal';
import type { Deadline } from '../lib/deadline';
import { DeadlineExceededError } from '../lib/deadline';
import { createTranscriber } from '../stt';
import { SttError } from '../stt/provider';
import { takePending } from '../tools/pending';
import { createSynthesizer } from '../tts';
import { speakable, TtsError } from '../tts/provider';
import type { Env } from '../types';

/**
 * @fileoverview A turn of the voice channel: audio in, audio out.
 *
 * Two things separate this from `telegram/handler.ts` and both come from the same fact:
 * the client stays connected and waits for the answer.
 *
 * 1. **There is no `waitUntil` gymnastics.** Cloudflare puts no wall-clock limit on a
 *    request while its client is connected, so the whole turn is awaited and the reply is
 *    the response. The 27 s budget of the webhook exists because Telegram retries after
 *    ~4 s, and there is no Telegram here.
 * 2. **There is no dedupe write.** No `update_id` to claim means no KV write per turn, so
 *    this channel costs nothing against the 1,000/day the free plan allows, the resource
 *    docs/operations.md flags as the tight one.
 */

/** Cap for transcription, further bounded by the global budget. */
const MAX_STT_MS = 12_000;
/** Cap for synthesis, further bounded by the global budget. */
const MAX_TTS_MS = 12_000;

/**
 * What has to be left after transcribing for the agent to be worth starting. Same
 * minimum the agent enforces on itself before a model call.
 */
const MIN_AGENT_MS = 4_000;

/** Everything a voice turn needs: bindings, configuration, budget and who is speaking. */
export interface VoiceContext {
  env: Env;
  config: Config;
  deadline: Deadline;
  /**
   * Always 'voice', and it is what the turn is for: it opens the prompt on the right
   * channel and puts `send_to_telegram` in the catalogue, so "pásamelo por Telegram"
   * stops being answered with "ya estamos en Telegram".
   */
  channel: 'voice';
  /** The Telegram chat this shares a conversation row with. See `contextFor` in routes.ts. */
  chatId: number;
  principal: Principal;
}

/** Milliseconds spent in each stage of a turn, reported back to the client. */
export interface StageTimings {
  stt?: number;
  agent?: number;
  tts?: number;
  total: number;
}

/** The result of a voice turn: the reply text, its audio when there is any, and timings. */
export interface VoiceOutcome {
  kind: 'text' | 'confirm';
  /** What the user said, when this turn started with audio. */
  transcript?: string;
  /** The full reply, always. The audio may carry less of it (see `speakable`). */
  text: string;
  /** Present only on `kind: 'confirm'`. Consumed by POST /voice/confirm. */
  confirmToken?: string;
  /** Absent when synthesis failed. The text survives; the audio is the expendable half. */
  speech?: { audio: ArrayBuffer; mimeType: string };
  /** Something the user should read but not hear, e.g. why there is no audio. */
  notice?: string;
  timings: StageTimings;
}

/**
 * Runs a spoken turn, from bytes to bytes.
 *
 * @param audio - The recording uploaded by the voice page.
 * @param mimeType - The recording's MIME type.
 * @param ctx - The turn's context.
 * @return The reply, with its audio when synthesis made it in time.
 */
export async function runVoiceTurn(
  audio: ArrayBuffer,
  mimeType: string,
  ctx: VoiceContext,
): Promise<VoiceOutcome> {
  const startedAt = Date.now();
  const timings: StageTimings = { total: 0 };

  const sttStart = Date.now();
  const transcriber = createTranscriber(ctx.env, ctx.config);
  const transcript = await transcriber.transcribe(audio, mimeType, {
    timeoutMs: ctx.deadline.budgetFor(MAX_STT_MS),
  });
  timings.stt = Date.now() - sttStart;

  if (!transcript) {
    // Never hand an empty string to the model: it would answer something, confidently.
    return finish(
      ctx,
      { kind: 'text', text: new SttError('empty', 'sin texto').userMessage },
      timings,
      startedAt,
    );
  }

  return askAgent(transcript, 'voice', ctx, timings, startedAt);
}

/**
 * Runs the same turn with the microphone taken out of the loop.
 *
 * It exists as a control, not as a feature. When an answer is wrong there are two
 * suspects (what the STT heard and what the model did with it) and they are impossible to
 * tell apart from the outside: a truncated recording and a model that ignored the message
 * both come back as "no tengo nada que apuntar". Typing the same sentence answers which
 * one it was in one turn.
 *
 * It writes to the same history as everything else, so the control is genuinely the same
 * conversation and not a clean room.
 *
 * @param text - The typed sentence that stands in for the transcript.
 * @param ctx - The turn's context.
 * @return The reply, with its audio when synthesis made it in time.
 */
export async function runVoiceText(text: string, ctx: VoiceContext): Promise<VoiceOutcome> {
  return askAgent(text, 'text', ctx, { total: 0 }, Date.now());
}

/**
 * Hands the user's words to the agent and voices whatever it answers.
 *
 * @param text - What the user said or typed.
 * @param source - Where the text came from, stored as `messages.source`.
 * @param ctx - The turn's context.
 * @param timings - The timings gathered so far; the agent stage is added to them.
 * @param startedAt - When the turn started, in epoch milliseconds.
 * @return The reply, or a confirmation request when the agent wants a press first.
 * @throws DeadlineExceededError When too little budget is left to start the agent.
 */
async function askAgent(
  text: string,
  // 'voice' and 'text' and nothing else: `messages.source` is constrained to
  // ('text','voice','photo'). A fourth value would need a migration, and `saveTurns`
  // swallows its errors, so the symptom of getting it wrong would be a conversation that
  // quietly stops being remembered.
  source: 'voice' | 'text',
  ctx: VoiceContext,
  timings: StageTimings,
  startedAt: number,
): Promise<VoiceOutcome> {
  if (!ctx.deadline.hasRoomFor(MIN_AGENT_MS)) {
    throw new DeadlineExceededError();
  }

  const agentStart = Date.now();
  const result = await runAgent(
    {
      chatId: ctx.chatId,
      from: ctx.principal,
      text,
      source,
      ...(source === 'voice' ? { transcriptRaw: text } : {}),
    },
    ctx,
  );
  timings.agent = Date.now() - agentStart;

  return finish(
    ctx,
    result.kind === 'confirm'
      ? { kind: 'confirm', text: result.text, confirmToken: result.token, transcript: text }
      : { kind: 'text', text: result.text, transcript: text },
    timings,
    startedAt,
  );
}

/**
 * Runs the other half of a confirmation, with the button living in the browser instead of
 * in Telegram.
 *
 * Telegram is told nothing about any of this, deliberately: the voice channel borrows its
 * conversation row and nothing else. What it does share is the rule: nothing destructive
 * runs off a spoken sentence alone, there is always a press in between.
 *
 * @param token - The pending-action token the page received with the confirm reply.
 * @param action - Whether the user pressed confirm or cancel.
 * @param ctx - The turn's context.
 * @return The outcome of the action, or why nothing ran.
 */
export async function runVoiceConfirm(
  token: string,
  action: 'ok' | 'cancel',
  ctx: VoiceContext,
): Promise<VoiceOutcome> {
  const startedAt = Date.now();
  const timings: StageTimings = { total: 0 };

  const pending = await takePending(ctx.env, ctx.chatId, token);
  if (!pending) {
    return finish(
      ctx,
      {
        kind: 'text',
        text: 'Esa confirmación ha caducado o ya se usó. Pídemelo otra vez si sigue haciendo falta.',
      },
      timings,
      startedAt,
    );
  }

  if (action === 'cancel') {
    return finish(ctx, { kind: 'text', text: 'Cancelado, no he tocado nada.' }, timings, startedAt);
  }

  const agentStart = Date.now();
  const outcome = await executeConfirmed(
    pending,
    { chatId: ctx.chatId, from: ctx.principal },
    ctx,
  );
  timings.agent = Date.now() - agentStart;

  return finish(ctx, { kind: 'text', text: outcome }, timings, startedAt);
}

/**
 * Puts a voice on a reply, and gives up on the voice rather than on the reply.
 *
 * The order matters: a TTS failure must never cost the answer. Losing the audio is a
 * degraded turn the user can still read; losing the text because synthesis failed is the
 * same silence the whole project is built to avoid.
 *
 * @param ctx - The turn's context.
 * @param outcome - The reply without timings.
 * @param timings - The timings gathered so far; the TTS stage is added to them.
 * @param startedAt - When the turn started, in epoch milliseconds.
 * @return The reply with its audio, or with a notice explaining why there is none.
 */
async function finish(
  ctx: VoiceContext,
  outcome: Omit<VoiceOutcome, 'timings'>,
  timings: StageTimings,
  startedAt: number,
): Promise<VoiceOutcome> {
  const spoken = speakable(outcome.text);
  const budget = ctx.deadline.budgetFor(MAX_TTS_MS);

  if (budget < 1_000) {
    return {
      ...outcome,
      notice: 'Me he quedado sin tiempo para leerlo en voz alta.',
      timings: { ...timings, total: Date.now() - startedAt },
    };
  }

  const ttsStart = Date.now();
  try {
    const synthesizer = createSynthesizer(ctx.env, ctx.config);
    const speech = await synthesizer.synthesize(spoken, { timeoutMs: budget });
    timings.tts = Date.now() - ttsStart;
    return { ...outcome, speech, timings: { ...timings, total: Date.now() - startedAt } };
  } catch (error) {
    timings.tts = Date.now() - ttsStart;
    const notice = error instanceof TtsError ? error.userMessage : 'No he podido generar el audio.';
    console.error(
      JSON.stringify({
        event: 'voice_tts_failed',
        error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
        chars: spoken.length,
        elapsed_ms: timings.tts,
        budget_left_ms: ctx.deadline.remainingMs(),
      }),
    );
    return { ...outcome, notice, timings: { ...timings, total: Date.now() - startedAt } };
  }
}
