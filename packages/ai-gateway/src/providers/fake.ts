import { createHash } from 'node:crypto';
import { ProviderError, type ProviderFailure } from '../errors';
import type {
  AudioInput,
  Embedder,
  EmbedKind,
  EmbedResult,
  GenerateRequest,
  GenerateResult,
  SpeechToText,
  TextGenerator,
  TranscribeResult,
} from '../types';

export interface FakeIdentity {
  id: string;
  model: string;
  local: boolean;
}

/** Test and dev control over a fake provider: count calls, script failures, set the answer. */
export class FakeControl {
  calls = 0;
  /** Failures to raise on the next calls, oldest first. */
  private readonly failures: ProviderError[] = [];
  /** Overrides the generated text for the next calls. */
  answer: ((request: GenerateRequest) => string) | undefined;

  failNext(kind: ProviderFailure, retryAfterMs?: number, times = 1): void {
    for (let i = 0; i < times; i += 1) {
      this.failures.push(new ProviderError(kind, `simulated ${kind}`, retryAfterMs));
    }
  }

  failAlways(kind: ProviderFailure, retryAfterMs?: number): void {
    this.alwaysFail = new ProviderError(kind, `simulated ${kind}`, retryAfterMs);
  }

  heal(): void {
    this.alwaysFail = undefined;
    this.failures.length = 0;
  }

  private alwaysFail: ProviderError | undefined;

  /** Called at the start of every fake call. */
  enter(): void {
    this.calls += 1;
    const failure = this.alwaysFail ?? this.failures.shift();
    if (failure) throw failure;
  }
}

const wordCount = (text: string) => text.split(/\s+/).filter(Boolean).length;

export class FakeSpeechToText implements SpeechToText {
  readonly id: string;
  readonly model: string;
  readonly local: boolean;
  constructor(
    identity: FakeIdentity,
    readonly control = new FakeControl(),
  ) {
    ({ id: this.id, model: this.model, local: this.local } = identity);
  }

  transcribe(audio: AudioInput): Promise<TranscribeResult> {
    this.control.enter();
    const seconds = Math.round(audio.durationSeconds);
    return Promise.resolve({
      text: `Fake transcript of ${String(seconds)} seconds of audio.`,
      language: 'en',
      segments: [{ start: 0, end: audio.durationSeconds, text: 'Fake transcript.' }],
    });
  }
}

export class FakeTextGenerator implements TextGenerator {
  readonly id: string;
  readonly model: string;
  readonly local: boolean;
  constructor(
    identity: FakeIdentity,
    readonly control = new FakeControl(),
  ) {
    ({ id: this.id, model: this.model, local: this.local } = identity);
  }

  generate(request: GenerateRequest): Promise<GenerateResult> {
    this.control.enter();
    const text =
      this.control.answer?.(request) ??
      request.fixture ??
      (request.json ? '{}' : 'This is a fake answer.');
    return Promise.resolve({
      text,
      tokensIn: Math.ceil(wordCount(request.system + request.prompt) * 1.3),
      tokensOut: Math.ceil(wordCount(text) * 1.3),
    });
  }
}

export class FakeEmbedder implements Embedder {
  readonly id: string;
  readonly model: string;
  readonly local: boolean;
  constructor(
    identity: FakeIdentity,
    private readonly dimensions: number,
    readonly control = new FakeControl(),
  ) {
    ({ id: this.id, model: this.model, local: this.local } = identity);
  }

  embed(texts: string[], _kind?: EmbedKind): Promise<EmbedResult> {
    this.control.enter();
    return Promise.resolve({
      // The kind is ignored, so a search for an entry's exact text finds it.
      vectors: texts.map((text) => this.vector(text)),
      tokensIn: texts.reduce((sum, t) => sum + wordCount(t), 0),
    });
  }

  /** Deterministic unit vector: the same text always maps to the same point. */
  private vector(text: string): number[] {
    const out: number[] = [];
    for (let block = 0; out.length < this.dimensions; block += 1) {
      const digest = createHash('sha256')
        .update(`${String(block)}:${text}`)
        .digest();
      for (const byte of digest) out.push(byte - 127.5);
    }
    const values = out.slice(0, this.dimensions);
    const norm = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0));
    return values.map((v) => v / norm);
  }
}
