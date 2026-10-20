# Voice notes and photos

## Purpose

Telegram messages that are not text: voice notes are transcribed and enter as a text message
(phase 3); photos travel to a vision model with the caption as the message (phase 10). The web
voice page has its own path ([voice-channel.md](voice-channel.md)).

## Key files

| File | Role |
|---|---|
| `src/telegram/handler.ts` | `transcribeVoice`, photo download, budgets |
| `src/telegram/client.ts` | `getFile`, `downloadFile`, size caps |
| `src/telegram/photos.ts` | `pickPhotoSize` |
| `src/stt/` | `Transcriber` interface, OpenAI and Workers AI providers, silence filter |
| `src/agent.ts` | Photo-turn confirmation of every write |

## Voice notes

1. `message.voice` (or `message.audio`) → `getFile` → download. Files whose declared size exceeds
   20 MB (Telegram's cap) are rejected before downloading.
2. Transcription with `STT_PROVIDER`:
   - `openai` (production): `whisper-1`, takes Telegram's OGG/Opus without conversion, clearly
     better with Spanish phone audio ([decisions.md](../decisions.md) D4).
   - `workers-ai`: `@cf/openai/whisper-large-v3-turbo`, free and in-network, worse in Spanish; the
     binding ignores timeouts.
   - `STT_LANGUAGE = "es"` pinned, more accurate than autodetect.
3. The transcript takes the same path as a text message, with `source = 'voice'` and the raw
   transcript in `transcript_raw` (the first thing to check when the agent understood something odd).

**An empty transcript never reaches the model**: the reply asks to repeat. Whisper's known silence
hallucinations ("Subtítulos ... amara.org", "thanks for watching") are filtered to empty first.

**Budget**: download 6 s per attempt (`getFile` and the file share that cap; when `getFile` had its
own 8 s outside it, a download "within cap" could take 23 of the 27 s), transcription 10 s. It once
had 15 s on the theory that long notes are slow; they are not (OGG/Opus at ~16 kbps, a minute is
~120 KB). Failures are momentary spikes on Telegram's file server, so it cuts sooner and **retries
once**, only if 20 s remain for transcribing and answering. If it still fails, it says so without
inventing a cause and logs `voice_download_failed` with size, duration and budget left.

## Photos

A school letter, a poster, a receipt, a whiteboard: out come tasks and appointments. The path is
the audio one without transcription; the caption is the message text.

### Which size

One photo arrives in several sizes (90, 320, 800, 1280 px...). The last one is the slowest and most
expensive and no more legible. `pickPhotoSize` takes **the biggest under both caps**: 1,280 px on
the long edge (`MAX_PHOTO_EDGE`) and 700 KB (`MAX_PHOTO_BYTES`); if nothing fits, the smallest
(a barely readable photo beats "unusable"). The array is re-sorted rather than trusted. The mime is
hardcoded `image/jpeg`: Telegram compresses to JPEG and sends no mime for photos.

### Budget

Download 8 s with one retry (same failure mode as audio), and 10 s reserved for the answer
(`MIN_PHOTO_ANSWER_MS`): a call carrying an image is slower and a photo with several things spends
a second iteration. `supportsImages` is checked **before** downloading; a text-only model gets a
sentence naming it.

### One confirmation before writing anything

The date guardrails read the user's message, and **a photo with no caption has no message**
([dates.md](dates.md)). One photo also fires several writes. So on a photo turn **every tool that
writes waits for one confirmation**, destructive or not. That is what `mutates` is for:
`requiresConfirmation` asks "is it irreversible?", `mutates` asks "does it write?". Reads still run,
because the model needs them to word itself.

- Every writing tool has a `confirmationPrompt` stating what the arguments say, dates in words
  ("¿Apunto 'Llevar el impreso' para el 3 de septiembre a las 10:00?"). That sentence is the
  guardrail: it is where a day misread off a letter is caught.
- **The caption travels with the pending action** and feeds the guardrails when the button is
  pressed; otherwise "pásalo al jueves" under the photo would be lost.
- After confirming, the reply states what was stored with its real date, which can differ from the
  question when a guardrail corrected it.

### The prompt

"No puedo ver imágenes" is conditional on `supportsImages`. The photo rules are about what **not**
to do, because the failure is filling in what the photo does not say: no hour if the poster has
none, no day rather than a made-up day, no describing the image.

## Gotchas

- **What the history keeps**: `source = 'photo'`, the `file_id` in `attachment_ref` (never the
  image: base64 would fill the window) and a `[foto]` marker in the text. Only when the turn ends in
  a text reply: a photo that leads to writes goes through confirmation, and neither the turn nor the
  confirmed result is persisted.
- **An album is several messages**: each photo is its own update, turn and confirmation.
- **A photo sent "as a file"** lands in `message.document` and is not read.
- **Documents, stickers and the rest** get "Por ahora solo entiendo texto, audio y fotos."

## Related

[voice-channel.md](voice-channel.md), [dates.md](dates.md),
[architecture.md](../architecture.md#confirmations), [operations.md](../operations.md#the-time-budget).
