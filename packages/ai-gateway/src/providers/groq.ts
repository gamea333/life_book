import { z } from 'zod';
import type {
  AudioInput,
  GenerateRequest,
  GenerateResult,
  SpeechToText,
  TextGenerator,
  TranscribeResult,
} from '../types';
import { callProvider, type FetchLike } from './http';

const BASE_URL = 'https://api.groq.com/openai/v1';

export interface RemoteOptions {
  id: string;
  model: string;
  apiKey: string;
  fetch?: FetchLike;
}

const transcriptionSchema = z.object({
  text: z.string(),
  language: z.string().optional(),
  segments: z.array(z.object({ start: z.number(), end: z.number(), text: z.string() })).optional(),
});

export class GroqSpeechToText implements SpeechToText {
  readonly local = false;
  readonly id: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetch: FetchLike;

  constructor({ id, model, apiKey, fetch: fetchFn = fetch }: RemoteOptions) {
    this.id = id;
    this.model = model;
    this.apiKey = apiKey;
    this.fetch = fetchFn;
  }

  async transcribe(audio: AudioInput, options: { language?: string }): Promise<TranscribeResult> {
    const form = new FormData();
    form.set(
      'file',
      new Blob([new Uint8Array(audio.data)], { type: audio.mimeType }),
      'audio.webm',
    );
    form.set('model', this.model);
    form.set('response_format', 'verbose_json');
    if (options.language) form.set('language', options.language);
    const body = transcriptionSchema.parse(
      await callProvider(this.fetch, 'groq_stt', `${BASE_URL}/audio/transcriptions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}` },
        body: form,
      }),
    );
    return {
      text: body.text.trim(),
      ...(body.language && { language: body.language }),
      ...(body.segments && { segments: body.segments }),
    };
  }
}

const chatSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })).min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).optional(),
});

export class GroqTextGenerator implements TextGenerator {
  readonly local = false;
  readonly id: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetch: FetchLike;

  constructor({ id, model, apiKey, fetch: fetchFn = fetch }: RemoteOptions) {
    this.id = id;
    this.model = model;
    this.apiKey = apiKey;
    this.fetch = fetchFn;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const body = chatSchema.parse(
      await callProvider(this.fetch, 'groq_llm', `${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: this.model,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.prompt },
          ],
          max_tokens: request.maxOutputTokens,
          temperature: 0.2,
          // Reasoning models spend output tokens on thinking; these tasks need little of it.
          ...(this.model.startsWith('openai/gpt-oss') && { reasoning_effort: 'low' }),
          ...(request.json && { response_format: { type: 'json_object' } }),
        }),
      }),
    );
    return {
      text: body.choices[0]?.message.content ?? '',
      tokensIn: body.usage?.prompt_tokens ?? 0,
      tokensOut: body.usage?.completion_tokens ?? 0,
    };
  }
}
