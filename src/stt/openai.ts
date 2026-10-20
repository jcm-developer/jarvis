import type { Transcriber, TranscribeOptions } from './provider';
import { SttError, stripSilenceArtefact } from './provider';

const ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Transcribes audio with OpenAI's API.
 *
 * Picked as the default because it accepts OGG/Opus without conversion, which is exactly
 * the format Telegram sends voice notes in, and because its accuracy in Spanish with
 * phone audio is noticeably better.
 *
 * It costs a few cents per hour of audio. For personal use that is irrelevant, but if
 * you would rather pay nothing there is `workers-ai`, which runs inside Cloudflare.
 */
export class OpenAITranscriber implements Transcriber {
  readonly name = 'openai';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    /** Pinning the language improves accuracy quite a bit over autodetecting it. */
    private readonly language: string,
  ) {}

  /**
   * Transcribes an audio clip through OpenAI's transcription endpoint.
   *
   * @param audio - The raw audio bytes.
   * @param mimeType - The audio's MIME type; it decides the file name sent with the upload.
   * @param [options] - The per-call cap, taken from the message's time budget.
   * @return The transcript, or '' when it was empty or a silence artefact.
   * @throws SttError When the key is rejected, the request fails or the API errors.
   */
  async transcribe(
    audio: ArrayBuffer,
    mimeType: string,
    options?: TranscribeOptions,
  ): Promise<string> {
    const form = new FormData();
    form.append('file', new Blob([audio], { type: mimeType }), fileNameFor(mimeType));
    form.append('model', this.model);
    form.append('language', this.language);
    form.append('response_format', 'json');

    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: 'POST',
        // No Content-Type on purpose: fetch must generate the multipart boundary.
        headers: { Authorization: `Bearer ${this.apiKey}` },
        body: form,
        signal: AbortSignal.timeout(Math.max(1_000, options?.timeoutMs ?? DEFAULT_TIMEOUT_MS)),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new SttError('upstream', `openai stt: ${detail}`);
    }

    if (response.status === 401 || response.status === 403) {
      throw new SttError('auth', 'openai stt: clave rechazada');
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      throw new SttError('upstream', `openai stt ${response.status}: ${detail.slice(0, 300)}`);
    }

    const body = (await response.json()) as { text?: string };
    return stripSilenceArtefact(body.text?.trim() ?? '');
  }
}

/**
 * Returns a file name whose extension matches the audio's MIME type.
 *
 * OpenAI's API picks the decoder from the file name's extension.
 *
 * @param mimeType - The audio's MIME type.
 * @return A file name such as `audio.ogg`, falling back to OGG for unknown types.
 */
function fileNameFor(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'audio.ogg';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'audio.mp3';
  if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'audio.m4a';
  if (mimeType.includes('wav')) return 'audio.wav';
  if (mimeType.includes('webm')) return 'audio.webm';
  return 'audio.ogg';
}
