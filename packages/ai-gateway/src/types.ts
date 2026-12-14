export const LANES = ['interactive', 'normal', 'background'] as const;
/** Who is waiting: a person (interactive), a user-triggered job (normal), or a batch (background). */
export type Lane = (typeof LANES)[number];

export const PURPOSES = ['transcribe', 'analyze', 'rollup', 'ask', 'embed', 'rewrite'] as const;
export type Purpose = (typeof PURPOSES)[number];

/** Per-provider ceilings. Absent means unlimited (local providers). */
export interface ProviderLimits {
  rpm?: number | undefined;
  rpd?: number | undefined;
  tpm?: number | undefined;
  tpd?: number | undefined;
  audioSecondsPerDay?: number | undefined;
}

export interface Usage {
  tokensIn: number;
  tokensOut: number;
  audioSeconds: number;
}

interface ProviderBase {
  /** Route key from the config, e.g. `groq_stt`. */
  readonly id: string;
  readonly model: string;
  /** Local providers never send data off the machine, so consent does not gate them. */
  readonly local: boolean;
}

export interface AudioInput {
  data: Uint8Array;
  mimeType: string;
  durationSeconds: number;
}

export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface TranscribeResult {
  text: string;
  language?: string;
  segments?: TranscriptSegment[];
}

/** Which provider answered a call (stored with the result, e.g. `transcripts.provider`). */
export interface ServedBy {
  provider: string;
  model: string;
}

export interface SpeechToText extends ProviderBase {
  transcribe(audio: AudioInput, options: { language?: string }): Promise<TranscribeResult>;
}

export interface GenerateRequest {
  system: string;
  prompt: string;
  /** Ask the model for a JSON object. */
  json: boolean;
  maxOutputTokens: number;
  /** Used only by fake providers: the canned answer to return. */
  fixture?: string;
}

export interface GenerateResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

export interface TextGenerator extends ProviderBase {
  generate(request: GenerateRequest): Promise<GenerateResult>;
}

export interface EmbedResult {
  vectors: number[][];
  tokensIn: number;
}

/** Stored text is a `passage`; a search is a `query` (E5 embeds them differently). */
export type EmbedKind = 'passage' | 'query';

export interface Embedder extends ProviderBase {
  embed(texts: string[], kind: EmbedKind): Promise<EmbedResult>;
  /** Loads the model ahead of the first request, where that takes time. */
  warm?(): Promise<void>;
}

export type Provider = SpeechToText | TextGenerator | Embedder;

export function isSpeechToText(p: Provider): p is SpeechToText {
  return 'transcribe' in p;
}
export function isTextGenerator(p: Provider): p is TextGenerator {
  return 'generate' in p;
}
export function isEmbedder(p: Provider): p is Embedder {
  return 'embed' in p;
}
