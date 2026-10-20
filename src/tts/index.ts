import type { Config } from '../config';
import type { Env } from '../types';
import { OpenAISynthesizer } from './openai';
import type { Synthesizer } from './provider';
import { TtsError } from './provider';
import { WorkersAiSynthesizer } from './workers-ai';

/** The synthesis backends `TTS_PROVIDER` can select. */
export const TTS_PROVIDERS = ['openai', 'workers-ai'] as const;
/** Name of a supported synthesis backend. */
export type TtsProviderName = (typeof TTS_PROVIDERS)[number];

/**
 * Checks whether a configured value names a supported synthesis backend.
 *
 * @param value - The raw value read from the environment.
 * @return True when `value` is one of `TTS_PROVIDERS`.
 */
export function isTtsProviderName(value: string): value is TtsProviderName {
  return (TTS_PROVIDERS as readonly string[]).includes(value);
}

/**
 * Builds the synthesizer selected in the configuration.
 *
 * @param env - The Worker bindings, for the Workers AI binding and the OpenAI key.
 * @param config - The parsed configuration with the provider, model, voice and language.
 * @return The synthesizer for the configured provider.
 * @throws TtsError With kind `auth` when OpenAI is selected and its key is missing.
 */
export function createSynthesizer(env: Env, config: Config): Synthesizer {
  if (config.ttsProvider === 'workers-ai') {
    return new WorkersAiSynthesizer(env.AI, config.ttsModel, config.ttsVoice, config.sttLanguage);
  }

  if (!env.OPENAI_API_KEY) {
    throw new TtsError('auth', 'Falta el secret OPENAI_API_KEY para sintetizar voz.');
  }
  return new OpenAISynthesizer(env.OPENAI_API_KEY, config.ttsModel, config.ttsVoice);
}
