import type {
  ChatOptions,
  FinishReason,
  LLMImage,
  LLMMessage,
  LLMProvider,
  LLMResponse,
  ToolCall,
  ToolSchema,
} from '../provider';
import { LLMError } from '../provider';

/**
 * @fileoverview Adapter for any API that speaks OpenAI's format.
 *
 * NVIDIA NIM, Groq, Together and several others expose exactly this contract, so a
 * single adapter covers them all: only `baseUrl`, the key and the model change. Plain
 * `fetch` is used instead of OpenAI's SDK to keep a heavy dependency out of the Worker
 * bundle.
 */

interface WireToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

/**
 * Content in parts, which is how an image travels.
 *
 * A plain string still works and is what every message without an attachment sends: the
 * array form costs more tokens to serialise for nothing, and it is only accepted on
 * 'user' messages anyway.
 */
type WireContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail: 'auto' | 'low' | 'high' } };

interface WireMessage {
  role: string;
  content?: string | null | WireContentPart[];
  tool_calls?: WireToolCall[];
  tool_call_id?: string;
}

interface WireResponse {
  choices?: Array<{ message?: WireMessage; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

/** How to reach one OpenAI-compatible endpoint, and the defaults for its calls. */
export interface OpenAICompatibleOptions {
  name: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  /** Decided in `llm/index.ts` from the model's name. Off unless it is known to see. */
  supportsImages?: boolean;
  /** Decided in `llm/index.ts` from the model's name, like `supportsImages`. */
  reasoning?: boolean;
}

const RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504]);
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 2_000;

/**
 * Shortest attempt worth starting after the pause. A retry with less than this left would
 * time out anyway, and it would do so after the caller's budget had already run out.
 */
const MIN_RETRY_ATTEMPT_MS = 3_000;

/** An `LLMProvider` over the Chat Completions API of any OpenAI-compatible service. */
export class OpenAICompatibleProvider implements LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly supportsImages: boolean;

  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly temperature: number;
  private readonly maxTokens: number;
  private readonly timeoutMs: number;
  private readonly reasoning: boolean;

  /**
   * Builds the adapter, filling in the defaults the options leave out.
   *
   * @param options - Endpoint, key, model and optional per-call defaults.
   */
  constructor(options: OpenAICompatibleOptions) {
    this.name = options.name;
    this.model = options.model;
    this.supportsImages = options.supportsImages ?? false;
    this.reasoning = options.reasoning ?? false;
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.temperature = options.temperature ?? 0.6;
    this.maxTokens = options.maxTokens ?? 800;
    // Per-call cap. The real limit comes from the message's global budget (see
    // lib/deadline.ts), which may cut it down further.
    this.timeoutMs = options.timeoutMs ?? 20_000;
  }

  /**
   * Sends the conversation to `/chat/completions` and returns the parsed reply.
   *
   * @param messages - The conversation so far, system prompt first.
   * @param [tools] - The tools the model may call; when empty none are offered.
   * @param [options] - Per-call time cap and output-token cap.
   * @return The reply with reasoning stripped, its tool calls and the token usage.
   */
  async chat(
    messages: LLMMessage[],
    tools?: ToolSchema[],
    options?: ChatOptions,
  ): Promise<LLMResponse> {
    const maxTokens = options?.maxTokens ?? this.maxTokens;
    const body: Record<string, unknown> = {
      model: this.model,
      messages: messages.map(toWireMessage),
      // Reasoning models answer 400 to `max_tokens` and to any temperature but the
      // default. Effort goes to 'none' because on Chat Completions that is the only
      // level at which they accept tools, and because thinking would spend the time
      // budget and output tokens on replies of thirty words.
      ...(this.reasoning
        ? { max_completion_tokens: maxTokens, reasoning_effort: 'none' }
        : { temperature: this.temperature, max_tokens: maxTokens }),
      stream: false,
    };

    if (tools && tools.length > 0) {
      body['tools'] = tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      }));
      body['tool_choice'] = options?.toolChoice ?? 'auto';
    }

    const response = await this.request(body, options?.timeoutMs ?? this.timeoutMs);
    return this.parse(response);
  }

  /**
   * Posts the request, retrying once on network failures and retryable statuses.
   *
   * `timeoutMs` covers every attempt and the pause between them, not each one: it is what
   * the message's `Deadline` granted, and giving the retry a fresh full timeout is how a
   * slow 503 used to run past `waitUntil()`'s margin and leave the user with no reply.
   *
   * @param body - The Chat Completions payload.
   * @param timeoutMs - Total cap for all attempts, taken from the message's budget.
   * @return The successful HTTP response.
   */
  private async request(body: unknown, timeoutMs: number): Promise<Response> {
    let lastError: LLMError | undefined;
    const endsAt = Date.now() + Math.max(1_000, timeoutMs);
    // Whether a retry still fits: the pause plus an attempt long enough to be useful.
    const roomForRetry = () => endsAt - Date.now() >= RETRY_DELAY_MS + MIN_RETRY_ATTEMPT_MS;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            Accept: 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(Math.max(1, endsAt - Date.now())),
        });
      } catch (error) {
        // AbortSignal.timeout produces a TimeoutError; the rest are network failures.
        const isTimeout = error instanceof Error && error.name === 'TimeoutError';
        const detail = error instanceof Error ? error.message : String(error);

        // A timeout is NOT retried: it would double the worst case exactly when we are
        // already late, and the one waiting on the other side is a person watching the
        // chat.
        if (isTimeout) {
          throw new LLMError('timeout', `${this.name}: ${detail}`);
        }

        lastError = new LLMError('upstream', `${this.name}: ${detail}`);
        if (attempt < MAX_ATTEMPTS && roomForRetry()) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        throw lastError;
      }

      if (response.ok) return response;

      const detail = await safeErrorDetail(response);

      if (response.status === 401 || response.status === 403) {
        // Retrying does not fix an invalid key.
        throw new LLMError('auth', `${this.name}: ${detail}`, response.status);
      }

      const kind = response.status === 429 ? 'rate_limit' : 'upstream';
      lastError = new LLMError(kind, `${this.name}: ${detail}`, response.status);

      if (RETRYABLE_STATUS.has(response.status) && attempt < MAX_ATTEMPTS && roomForRetry()) {
        await sleep(RETRY_DELAY_MS);
        continue;
      }
      throw lastError;
    }

    throw lastError ?? new LLMError('upstream', `${this.name}: fallo desconocido`);
  }

  private async parse(response: Response): Promise<LLMResponse> {
    let data: WireResponse;
    try {
      data = (await response.json()) as WireResponse;
    } catch {
      throw new LLMError('malformed', `${this.name}: la respuesta no era JSON`);
    }

    const choice = data.choices?.[0];
    if (!choice?.message) {
      throw new LLMError('malformed', `${this.name}: respuesta sin choices`);
    }

    const toolCalls: ToolCall[] = (choice.message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      arguments: call.function.arguments,
    }));

    return {
      // A reply never comes back in parts: that shape only exists on the way out, for
      // an image. Anything else is treated as no text at all.
      content: stripReasoning(
        typeof choice.message.content === 'string' ? choice.message.content : null,
      ),
      toolCalls,
      finishReason: toFinishReason(choice.finish_reason),
      usage: {
        promptTokens: data.usage?.prompt_tokens ?? 0,
        completionTokens: data.usage?.completion_tokens ?? 0,
      },
    };
  }
}

function toWireMessage(message: LLMMessage): WireMessage {
  const wire: WireMessage = { role: message.role, content: message.content };

  if (message.images?.length) {
    // With an attachment the content becomes an array of parts. The text goes first
    // because that is the order the models were trained on, and it is skipped when
    // empty: a photo with no caption is a legitimate message, and an empty text part
    // is one more thing for the model to interpret.
    const parts: WireContentPart[] = [];
    const text = message.content?.trim();
    if (text) parts.push({ type: 'text', text });
    for (const image of message.images) {
      parts.push({
        type: 'image_url',
        // 'auto' and not 'high': the size is already chosen when picking which of
        // Telegram's versions to download (telegram/photos.ts), and asking for more
        // detail here would spend tokens re-reading a picture that was compressed
        // before it ever arrived.
        image_url: { url: toDataUrl(image), detail: 'auto' },
      });
    }
    wire.content = parts;
  }

  if (message.toolCalls?.length) {
    wire.tool_calls = message.toolCalls.map((call) => ({
      id: call.id,
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments },
    }));
  }
  if (message.toolCallId) {
    wire.tool_call_id = message.toolCallId;
  }
  return wire;
}

function toFinishReason(raw: string | undefined): FinishReason {
  switch (raw) {
    case 'stop':
    case 'tool_calls':
    case 'length':
      return raw;
    default:
      return 'other';
  }
}

function toDataUrl(image: LLMImage): string {
  return `data:${image.mimeType};base64,${toBase64(image.data)}`;
}

/**
 * Encodes a buffer as base64, in chunks.
 *
 * In chunks because spreading hundreds of thousands of bytes at once blows the stack.
 *
 * The same shape as in `stt/workers-ai.ts`, and deliberately not shared with it: a
 * five-line helper in a module of its own so two call sites can import it costs more
 * than the duplication, and neither of them is going to change.
 *
 * @param buffer - The raw bytes, typically a photo.
 * @return The standard (not URL-safe) base64 encoding.
 */
function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Removes the `<think>` blocks some reasoning models put in their reply.
 *
 * Reasoning models (Nemotron, DeepSeek-R1) emit their chain of thought between
 * <think></think> inside the content itself. The user does not care about it, and
 * without this it would show up in full on Telegram.
 *
 * @param content - The reply's text, if any.
 * @return The text without reasoning, or null when nothing else is left.
 */
function stripReasoning(content: string | null): string | null {
  if (!content) return content;
  const cleaned = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return cleaned.length > 0 ? cleaned : null;
}

async function safeErrorDetail(response: Response): Promise<string> {
  try {
    const text = await response.text();
    try {
      const parsed = JSON.parse(text) as WireResponse & { detail?: string };
      return parsed.error?.message ?? parsed.detail ?? text.slice(0, 300);
    } catch {
      return text.slice(0, 300);
    }
  } catch {
    return `HTTP ${response.status}`;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
