import { z } from 'zod';
import type {
  AudioInput,
  Embedder,
  EmbedResult,
  GenerateRequest,
  GenerateResult,
  SpeechToText,
  TextGenerator,
  TranscribeResult,
} from '../types';
import { callProvider, type FetchLike } from './http';

export interface LocalOptions {
  id: string;
  model: string;
  baseUrl: string;
  fetch?: FetchLike;
}

const whisperSchema = z.object({ text: z.string() });

/** whisper.cpp's HTTP server (`whisper-server`): audio never leaves the machine. */
export class WhisperCppSpeechToText implements SpeechToText {
  readonly local = true;
  readonly id: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetch: FetchLike;

  constructor({ id, model, baseUrl, fetch: fetchFn = fetch }: LocalOptions) {
    this.id = id;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetchFn;
  }

  async transcribe(audio: AudioInput, options: { language?: string }): Promise<TranscribeResult> {
    const form = new FormData();
    form.set(
      'file',
      new Blob([new Uint8Array(audio.data)], { type: audio.mimeType }),
      'audio.webm',
    );
    form.set('response_format', 'json');
    form.set('language', options.language ?? 'auto');
    const body = whisperSchema.parse(
      await callProvider(
        this.fetch,
        this.id,
        `${this.baseUrl}/inference`,
        { method: 'POST', body: form },
        // CPU transcription is slow: allow roughly real time plus slack.
        Math.max(120_000, audio.durationSeconds * 1000 * 2),
      ),
    );
    return { text: body.text.trim() };
  }
}

const ollamaChatSchema = z.object({
  message: z.object({ content: z.string() }),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
});

export class OllamaTextGenerator implements TextGenerator {
  readonly local = true;
  readonly id: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetch: FetchLike;

  constructor({ id, model, baseUrl, fetch: fetchFn = fetch }: LocalOptions) {
    this.id = id;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetchFn;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const body = ollamaChatSchema.parse(
      await callProvider(this.fetch, this.id, `${this.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          options: { num_predict: request.maxOutputTokens, temperature: 0.2 },
          ...(request.json && { format: 'json' }),
        }),
      }),
    );
    return {
      text: body.message.content,
      tokensIn: body.prompt_eval_count ?? 0,
      tokensOut: body.eval_count ?? 0,
    };
  }
}

const ollamaEmbedSchema = z.object({
  embeddings: z.array(z.array(z.number())),
  prompt_eval_count: z.number().optional(),
});

export class OllamaEmbedder implements Embedder {
  readonly local = true;
  readonly id: string;
  readonly model: string;
  private readonly baseUrl: string;
  private readonly fetch: FetchLike;

  constructor({ id, model, baseUrl, fetch: fetchFn = fetch }: LocalOptions) {
    this.id = id;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetch = fetchFn;
  }

  async embed(texts: string[]): Promise<EmbedResult> {
    const body = ollamaEmbedSchema.parse(
      await callProvider(this.fetch, this.id, `${this.baseUrl}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: this.model, input: texts }),
      }),
    );
    return { vectors: body.embeddings, tokensIn: body.prompt_eval_count ?? 0 };
  }
}
