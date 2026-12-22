import { z } from 'zod';
import type { Embedder, EmbedKind, EmbedResult } from '../types';
import { ProviderError } from '../errors';
import { callProvider } from './http';
import type { RemoteOptions } from './groq';

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

const responseSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()) })),
});

/** gemini-embedding-2 takes the task as a text prefix; stored text and searches must match up. */
const PREFIX: Record<EmbedKind, string> = {
  passage: 'title: none | text: ',
  query: 'task: search result | query: ',
};

/**
 * Embeds text with the Gemini API, for servers too small to hold the local model (ADR 0020).
 * It is a cloud provider, so the gateway only calls it for users who agreed to AI. Its vectors
 * are not comparable with the local model's: a deployment uses one or the other, never both.
 */
export class GeminiEmbedder implements Embedder {
  readonly local = false;
  readonly id: string;
  readonly model: string;
  private readonly apiKey: string;
  private readonly dimensions: number;
  private readonly fetch: NonNullable<RemoteOptions['fetch']>;

  constructor({
    id,
    model,
    apiKey,
    dimensions,
    fetch: fetchFn = fetch,
  }: RemoteOptions & { dimensions: number }) {
    this.id = id;
    this.model = model;
    this.apiKey = apiKey;
    this.dimensions = dimensions;
    this.fetch = fetchFn;
  }

  async embed(texts: string[], kind: EmbedKind): Promise<EmbedResult> {
    const model = `models/${this.model}`;
    const { embeddings } = responseSchema.parse(
      await callProvider(
        this.fetch,
        this.id,
        `${BASE_URL}/models/${encodeURIComponent(this.model)}:batchEmbedContents`,
        {
          method: 'POST',
          headers: { 'x-goog-api-key': this.apiKey, 'content-type': 'application/json' },
          body: JSON.stringify({
            requests: texts.map((text) => ({
              model,
              content: { parts: [{ text: PREFIX[kind] + text }] },
              outputDimensionality: this.dimensions,
            })),
          }),
        },
      ),
    );
    if (
      embeddings.length !== texts.length ||
      embeddings.some((e) => e.values.length !== this.dimensions)
    ) {
      throw new ProviderError('unavailable', `${this.id} returned vectors of the wrong shape`);
    }
    const tokensIn = Math.ceil(texts.reduce((sum, t) => sum + t.length, 0) / 4);
    return { vectors: embeddings.map((e) => normalize(e.values)), tokensIn };
  }
}

/** Shortened vectors may not have unit length, which cosine search assumes. */
function normalize(vector: number[]): number[] {
  const length = Math.hypot(...vector);
  return length === 0 ? vector : vector.map((x) => x / length);
}
