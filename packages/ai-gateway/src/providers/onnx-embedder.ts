import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FeatureExtractionPipeline } from '@huggingface/transformers';
import type { Embedder, EmbedKind, EmbedResult } from '../types';

export interface OnnxEmbedderOptions {
  id: string;
  /** A Hugging Face model with ONNX weights, e.g. `Xenova/multilingual-e5-small`. */
  model: string;
  /** Where downloaded weights are kept (default `~/.cache/lifebook/models`), shared by processes. */
  cacheDir?: string;
  /** Texts embedded per model run; bounds memory for long entries. */
  batchSize?: number;
}

/**
 * Runs an E5 embedding model in this process with ONNX Runtime (Section 16.1): diary text never
 * leaves the machine to be indexed. E5 expects `passage: ` before stored text and `query: ` before
 * searches. Vectors are mean-pooled and normalised, so cosine distance is a dot product. The model
 * loads on first use or on `warm()`.
 */
export class OnnxEmbedder implements Embedder {
  readonly local = true;
  readonly id: string;
  readonly model: string;
  private readonly cacheDir: string;
  private readonly batchSize: number;
  private pipeline: Promise<FeatureExtractionPipeline> | undefined;

  constructor({ id, model, cacheDir, batchSize = 16 }: OnnxEmbedderOptions) {
    this.id = id;
    this.model = model;
    this.cacheDir = cacheDir ?? join(homedir(), '.cache', 'lifebook', 'models');
    this.batchSize = batchSize;
  }

  /** Loads (and on first run downloads) the model. Safe to call more than once. */
  warm(): Promise<void> {
    return this.load().then(() => undefined);
  }

  async embed(texts: string[], kind: EmbedKind): Promise<EmbedResult> {
    const extract = await this.load();
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += this.batchSize) {
      const batch = texts.slice(i, i + this.batchSize).map((t) => `${kind}: ${t}`);
      const output = await extract(batch, { pooling: 'mean', normalize: true });
      vectors.push(...(output.tolist() as number[][]));
    }
    // A rough count for usage records; the model's own tokenizer is not worth a second pass.
    const tokensIn = Math.ceil(texts.reduce((sum, t) => sum + t.length, 0) / 4);
    return { vectors, tokensIn };
  }

  private load(): Promise<FeatureExtractionPipeline> {
    this.pipeline ??= (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = this.cacheDir;
      return pipeline('feature-extraction', this.model, { dtype: 'q8' });
    })();
    // A failed load (no network for the first download) is retried on the next call.
    this.pipeline.catch(() => {
      this.pipeline = undefined;
    });
    return this.pipeline;
  }
}
