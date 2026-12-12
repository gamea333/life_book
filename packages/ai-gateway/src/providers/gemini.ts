import { z } from 'zod';
import type { GenerateRequest, GenerateResult, TextGenerator } from '../types';
import { callProvider } from './http';
import type { RemoteOptions } from './groq';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const responseSchema = z.object({
  candidates: z
    .array(z.object({ content: z.object({ parts: z.array(z.object({ text: z.string() })) }) }))
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
    })
    .optional(),
});

export class GeminiTextGenerator implements TextGenerator {
  readonly local = false;
  readonly id: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly fetch: NonNullable<RemoteOptions['fetch']>;

  constructor({ id, model, apiKey, fetch: fetchFn = fetch }: RemoteOptions) {
    this.id = id;
    this.model = model;
    this.apiKey = apiKey;
    this.fetch = fetchFn;
  }

  async generate(request: GenerateRequest): Promise<GenerateResult> {
    const body = responseSchema.parse(
      await callProvider(
        this.fetch,
        this.id,
        `${BASE_URL}/models/${encodeURIComponent(this.model)}:generateContent`,
        {
          method: 'POST',
          // The key travels in a header, not the URL, so it cannot leak into logs.
          headers: { 'x-goog-api-key': this.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: request.system }] },
            contents: [{ role: 'user', parts: [{ text: request.prompt }] }],
            generationConfig: {
              maxOutputTokens: request.maxOutputTokens,
              temperature: 0.2,
              ...(request.json && { responseMimeType: 'application/json' }),
            },
          }),
        },
      ),
    );
    const text = body.candidates?.[0]?.content.parts.map((p) => p.text).join('') ?? '';
    return {
      text,
      tokensIn: body.usageMetadata?.promptTokenCount ?? 0,
      tokensOut: body.usageMetadata?.candidatesTokenCount ?? 0,
    };
  }
}
