import type { Config } from '../config';
import type { Env } from '../types';
import { OpenAITranscriber } from './openai';
import type { Transcriber } from './provider';
import { SttError } from './provider';
import { WorkersAiTranscriber } from './workers-ai';

/** The transcription backends `STT_PROVIDER` can select. */
export const STT_PROVIDERS = ['openai', 'workers-ai'] as const;
/** Name of a supported transcription backend. */
export type SttProviderName = (typeof STT_PROVIDERS)[number];

/**
 * Checks whether a configured value names a supported transcription backend.
 *
 * @param value - The raw value read from the environment.
 * @return True when `value` is one of `STT_PROVIDERS`.
 */
export function isSttProviderName(value: string): value is SttProviderName {
  return (STT_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Builds the transcriber selected in the configuration.
 *
 * @param env - The Worker bindings, for the Workers AI binding and the OpenAI key.
 * @param config - The parsed configuration with the provider, model and language.
 * @return The transcriber for the configured provider.
 * @throws SttError With kind `auth` when OpenAI is selected and its key is missing.
 */
export function createTranscriber(env: Env, config: Config): Transcriber {
  if (config.sttProvider === 'workers-ai') {
    return new WorkersAiTranscriber(env.AI, config.sttModel, config.sttLanguage);
  }

  if (!env.OPENAI_API_KEY) {
    throw new SttError('auth', 'Falta el secret OPENAI_API_KEY para transcribir.');
  }
  return new OpenAITranscriber(env.OPENAI_API_KEY, config.sttModel, config.sttLanguage);
}
