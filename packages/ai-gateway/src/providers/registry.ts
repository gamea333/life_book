import { schema } from '@lifebook/db';
import type { AiEnv, GatewayConfig } from '../config';
import type { Provider } from '../types';
import { FakeControl, FakeEmbedder, FakeSpeechToText, FakeTextGenerator } from './fake';
import { GeminiTextGenerator } from './gemini';
import { GeminiEmbedder } from './gemini-embedder';
import { GroqSpeechToText, GroqTextGenerator } from './groq';
import type { FetchLike } from './http';
import { OllamaTextGenerator, WhisperCppSpeechToText } from './local';
import { OnnxEmbedder } from './onnx-embedder';

export interface ProviderSet {
  providers: Map<string, Provider>;
  /** Fake mode only: per-provider call counters and failure scripting. */
  controls: Map<string, FakeControl>;
}

/**
 * Builds every provider named in the config. In `fake` mode (the default, and the only mode tests
 * use) nothing real is constructed, so no code path can reach a provider's API. In `real` mode a
 * provider whose key or URL is missing is left out; routes then skip it.
 */
export function buildProviders(
  config: GatewayConfig,
  env: AiEnv,
  fetchFn?: FetchLike,
): ProviderSet {
  const providers = new Map<string, Provider>();
  const controls = new Map<string, FakeControl>();

  for (const [id, spec] of Object.entries(config.providers)) {
    const model =
      spec.adapter === 'onnx_embed' && env.EMBEDDING_MODEL ? env.EMBEDDING_MODEL : spec.model;
    const identity = { id, model, local: spec.local };

    if (spec.adapter === 'onnx_embed') {
      const mode = env.EMBEDDING_MODE ?? (env.AI_MODE === 'real' ? 'local' : 'fake');
      if (mode === 'local') {
        providers.set(
          id,
          new OnnxEmbedder({
            id,
            model,
            ...(env.EMBEDDING_CACHE_DIR && { cacheDir: env.EMBEDDING_CACHE_DIR }),
          }),
        );
        continue;
      }
    }

    if (env.AI_MODE === 'fake') {
      const control = new FakeControl();
      controls.set(id, control);
      if (spec.adapter === 'groq_stt' || spec.adapter === 'whisper_cpp') {
        providers.set(id, new FakeSpeechToText(identity, control));
      } else if (spec.adapter === 'onnx_embed' || spec.adapter === 'gemini_embed') {
        providers.set(id, new FakeEmbedder(identity, schema.EMBEDDING_DIMENSIONS, control));
      } else {
        providers.set(id, new FakeTextGenerator(identity, control));
      }
      continue;
    }

    const remote = (apiKey: string | undefined) =>
      apiKey ? { id, model, apiKey, ...(fetchFn && { fetch: fetchFn }) } : undefined;
    const local = (baseUrl: string | undefined) =>
      baseUrl ? { id, model, baseUrl, ...(fetchFn && { fetch: fetchFn }) } : undefined;

    switch (spec.adapter) {
      case 'groq_stt': {
        const options = remote(env.GROQ_API_KEY);
        if (options) providers.set(id, new GroqSpeechToText(options));
        break;
      }
      case 'groq_llm': {
        const options = remote(env.GROQ_API_KEY);
        if (options) providers.set(id, new GroqTextGenerator(options));
        break;
      }
      case 'gemini_llm': {
        const options = remote(env.GEMINI_API_KEY);
        if (options) providers.set(id, new GeminiTextGenerator(options));
        break;
      }
      case 'gemini_embed': {
        const options = remote(env.GEMINI_API_KEY);
        if (options) {
          providers.set(
            id,
            new GeminiEmbedder({ ...options, dimensions: schema.EMBEDDING_DIMENSIONS }),
          );
        }
        break;
      }
      case 'whisper_cpp': {
        const options = local(env.LOCAL_WHISPER_URL);
        if (options) providers.set(id, new WhisperCppSpeechToText(options));
        break;
      }
      case 'ollama_llm': {
        const options = local(env.OLLAMA_URL);
        if (options) providers.set(id, new OllamaTextGenerator(options));
        break;
      }
      case 'onnx_embed':
        providers.set(id, new FakeEmbedder(identity, schema.EMBEDDING_DIMENSIONS));
        break;
    }
  }
  return { providers, controls };
}
