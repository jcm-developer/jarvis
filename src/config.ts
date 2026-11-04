import { isProviderName, type ProviderName } from './llm';
import { isSttProviderName, type SttProviderName } from './stt';
import { isTtsProviderName, type TtsProviderName } from './tts';
import type { Env } from './types';
import type { WeatherLocation } from './weather/provider';

/** The validated, typed configuration every request works from. */
export interface Config {
  /** Authorised Telegram ids. Any other one is ignored silently. */
  allowedTelegramIds: Set<number>;
  defaultTimezone: string;
  llmProvider: ProviderName;
  llmModel: string;
  /** How many conversation rows are dragged along as context. */
  historyWindow: number;
  /** Cap on agentic loop rounds. Stops a confused model from burning the quota. */
  maxAgentIterations: number;
  sttProvider: SttProviderName;
  sttModel: string;
  sttLanguage: string;
  /**
   * Whether the voice channel is on. Off unless VOICE_ENABLED is exactly "true".
   *
   * Read once, here, so there is a single answer to the question: the voice routes check it
   * on every request and answer 404 when it is off, and a second reading somewhere else is
   * how a disabled feature ends up half reachable.
   */
  voiceEnabled: boolean;
  ttsProvider: TtsProviderName;
  ttsModel: string;
  /** A voice name on OpenAI, a speaker name on aura. melotts ignores it. */
  ttsVoice: string;
  /** Local hour (0-23) at which the cron's daily briefing goes out. */
  briefingHour: number;
  /**
   * Local day of the weekly review, 0 = Sunday (phase 13).
   *
   * A var and not a constant for one practical reason: without it the job can only be
   * tried out on Sundays, and a weekly message that is debugged once a week is a message
   * that never gets debugged.
   */
  reviewDay: number;
  /** Local hour (0-23) at which the weekly review goes out. */
  reviewHour: number;
  /**
   * Minutes of notice for the heads-up before an appointment. 0 turns the job off.
   *
   * It is capped rather than free: with more notice than the cron's own period the alert
   * would go out for something that is still hours away, which is what makes people mute
   * a bot.
   */
  eventAlertMinutes: number;
  /**
   * The day's window, in local hours, within which free slots are searched for.
   *
   * Without a declared window, "you are free from 03:00 to 07:00" is a technically
   * correct and useless answer: the calendar is empty at night because people sleep, not
   * because there is room for anything.
   */
  dayStartHour: number;
  dayEndHour: number;
  /**
   * Where the morning briefing's weather is for, or null when it is off. Coordinates and
   * not a place name: there is no places register yet (phase 29), and geocoding a name on
   * every briefing would be a second call that can fail for the same line.
   */
  weatherLocation: WeatherLocation | null;
}

const DEFAULT_MODELS: Record<ProviderName, string> = {
  openai: 'gpt-6-luna',
  groq: 'llama-3.3-70b-versatile',
  nvidia: 'meta/llama-3.3-70b-instruct',
};

const DEFAULT_STT_MODELS: Record<SttProviderName, string> = {
  openai: 'whisper-1',
  'workers-ai': '@cf/openai/whisper-large-v3-turbo',
};

const DEFAULT_TTS_MODELS: Record<TtsProviderName, string> = {
  openai: 'tts-1',
  'workers-ai': '@cf/deepgram/aura-2-es',
};

/**
 * Default TTS voice per provider.
 *
 * The two names are not interchangeable: `nova` is one of the
 * voices `tts-1` accepts, `aquila` is one of aura-2-es's ten Spanish speakers, and melotts
 * ignores this field entirely and picks by language.
 */
const DEFAULT_TTS_VOICES: Record<TtsProviderName, string> = {
  openai: 'nova',
  'workers-ai': 'aquila',
};

/** A required secret or setting is missing or unusable. */
export class ConfigError extends Error {}

/**
 * Validates the environment as the request starts.
 *
 * It fails loudly and early: a missing secret caught here is a readable error in the
 * logs, whereas caught midway through the flow it shows up as an opaque 401 from a
 * third-party API.
 *
 * @param env - The Worker environment: secrets plus wrangler.toml vars.
 * @return The parsed configuration, with defaults filled in.
 * @throws ConfigError When a required secret is missing or the allowlist is empty.
 */
export function loadConfig(env: Env): Config {
  const missing = (
    ['TELEGRAM_BOT_TOKEN', 'TELEGRAM_WEBHOOK_SECRET', 'ALLOWED_TELEGRAM_IDS'] as const
  ).filter((key) => !env[key]);
  if (missing.length > 0) {
    throw new ConfigError(
      `Faltan secrets: ${missing.join(', ')}. Defínelos con \`wrangler secret put <NOMBRE>\` ` +
        'o en `.dev.vars` para desarrollo local.',
    );
  }

  const allowedTelegramIds = parseIdList(env.ALLOWED_TELEGRAM_IDS);
  if (allowedTelegramIds.size === 0) {
    // With no whitelist the bot is an open service: anyone burns quota and, from Phase 2
    // onwards, writes to the database.
    throw new ConfigError(
      'ALLOWED_TELEGRAM_IDS no contiene ningún id válido. Debe ser una lista de números ' +
        'separados por coma (te lo da @userinfobot); el bot rechaza todo mientras esté vacío.',
    );
  }

  // An unknown LLM_PROVIDER falls back to nvidia instead of bringing the bot down: it is
  // a wrangler.toml var, and a typo there must not leave the assistant unreachable.
  const rawProvider = env.LLM_PROVIDER?.trim().toLowerCase() ?? '';
  const llmProvider: ProviderName = isProviderName(rawProvider) ? rawProvider : 'nvidia';
  if (rawProvider && !isProviderName(rawProvider)) {
    console.warn(`LLM_PROVIDER "${rawProvider}" no reconocido; usando "${llmProvider}"`);
  }

  const rawStt = env.STT_PROVIDER?.trim().toLowerCase() ?? '';
  const sttProvider: SttProviderName = isSttProviderName(rawStt) ? rawStt : 'openai';

  const rawTts = env.TTS_PROVIDER?.trim().toLowerCase() ?? '';
  const ttsProvider: TtsProviderName = isTtsProviderName(rawTts) ? rawTts : 'openai';

  // An inverted window would leave find_free_slots never returning a gap, and that is a
  // typo in wrangler.toml, not a reason to bring the bot down.
  const dayStartHour = parseHour(env.DAY_START_HOUR, 9);
  const dayEndHour = parseHour(env.DAY_END_HOUR, 21, 24);
  const sensibleDay = dayStartHour < dayEndHour;
  if (!sensibleDay) {
    console.warn(
      `DAY_START_HOUR (${dayStartHour}) no es anterior a DAY_END_HOUR (${dayEndHour}); ` +
        'se usa la franja por defecto 9-21',
    );
  }

  return {
    allowedTelegramIds,
    defaultTimezone: env.DEFAULT_TIMEZONE || 'Europe/Madrid',
    sttProvider,
    sttModel: env.STT_MODEL?.trim() || DEFAULT_STT_MODELS[sttProvider],
    sttLanguage: env.STT_LANGUAGE?.trim() || 'es',
    // Exactly "true" and nothing else. A typo in wrangler.toml leaves the channel off,
    // which is the safe way round for the only door that does not sit behind the whitelist.
    voiceEnabled: env.VOICE_ENABLED?.trim().toLowerCase() === 'true',
    ttsProvider,
    ttsModel: env.TTS_MODEL?.trim() || DEFAULT_TTS_MODELS[ttsProvider],
    ttsVoice: env.TTS_VOICE?.trim() || DEFAULT_TTS_VOICES[ttsProvider],
    llmProvider,
    llmModel: env.LLM_MODEL?.trim() || DEFAULT_MODELS[llmProvider],
    historyWindow: parsePositiveInt(env.HISTORY_WINDOW, 20),
    maxAgentIterations: parsePositiveInt(env.MAX_AGENT_ITERATIONS, 5),
    briefingHour: parseHour(env.BRIEFING_HOUR, 8),
    reviewDay: parseHour(env.REVIEW_DAY, 0, 6),
    reviewHour: parseHour(env.REVIEW_HOUR, 19),
    eventAlertMinutes: parseMinutes(env.EVENT_ALERT_MINUTES, 15),
    dayStartHour: sensibleDay ? dayStartHour : 9,
    dayEndHour: sensibleDay ? dayEndHour : 21,
    weatherLocation: parseLocation(env.WEATHER_LATITUDE, env.WEATHER_LONGITUDE),
  };
}

/**
 * Parses an hour of the day, falling back when it is missing or out of range.
 *
 * Separate from parsePositiveInt because 0:00 is a valid hour and a zero is not.
 *
 * `max` goes up to 24 for the end of a window: "until 24" is the next midnight, and with
 * the cap at 23 there would be no way to say "until the end of the day".
 *
 * @param raw - The env var as written, if set.
 * @param fallback - The value to use when `raw` is not a valid hour.
 * @param [max=23] - The highest accepted value.
 * @return The hour, or `fallback`.
 */
function parseHour(raw: string | undefined, fallback: number, max = 23): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback;
}

/**
 * Parses minutes in a closed range, where 0 is a valid value and means "off".
 *
 * Separate from parsePositiveInt for exactly that reason: there a zero is a typo, here
 * it is how the pre-appointment alert gets disabled without touching the code.
 *
 * @param raw - The env var as written, if set.
 * @param fallback - The value to use when `raw` is not valid.
 * @param [max=120] - The highest accepted value.
 * @return The minutes, or `fallback`.
 */
function parseMinutes(raw: string | undefined, fallback: number, max = 120): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback;
}

/**
 * Parses a pair of coordinates, or returns null when either is missing or out of range.
 *
 * Off rather than a default place: a briefing with someone else's weather is worse than
 * one without weather.
 *
 * @param rawLatitude - The latitude as written, if set.
 * @param rawLongitude - The longitude as written, if set.
 * @return The location, or null.
 */
function parseLocation(
  rawLatitude: string | undefined,
  rawLongitude: string | undefined,
): WeatherLocation | null {
  const latitude = Number.parseFloat(rawLatitude ?? '');
  const longitude = Number.parseFloat(rawLongitude ?? '');
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function parseIdList(raw: string | undefined): Set<number> {
  if (!raw) return new Set();
  const ids = raw
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part) => Number.parseInt(part, 10))
    .filter((id) => Number.isSafeInteger(id));
  return new Set(ids);
}
