import { readFileSync } from 'node:fs';
import { AI_QUOTA_ACTIONS, type AiQuotaAction } from '@lifebook/shared';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { LANES, PURPOSES } from './types';

const limitsSchema = z.object({
  rpm: z.number().int().positive().optional(),
  rpd: z.number().int().positive().optional(),
  tpm: z.number().int().positive().optional(),
  tpd: z.number().int().positive().optional(),
  audioSecondsPerDay: z.number().int().positive().optional(),
});

export const PROVIDER_ADAPTERS = [
  'groq_stt',
  'groq_llm',
  'gemini_llm',
  'whisper_cpp',
  'ollama_llm',
  'onnx_embed',
  'gemini_embed',
] as const;

const providerSchema = z.object({
  adapter: z.enum(PROVIDER_ADAPTERS),
  model: z.string().min(1),
  local: z.boolean().default(false),
  limits: limitsSchema.default({}),
});

export const USER_QUOTA_ACTIONS = AI_QUOTA_ACTIONS;
export type UserQuotaAction = AiQuotaAction;

export const gatewayConfigSchema = z
  .object({
    providers: z.record(z.string(), providerSchema),
    routes: z.object(
      Object.fromEntries(PURPOSES.map((p) => [p, z.array(z.string()).min(1)])) as Record<
        (typeof PURPOSES)[number],
        z.ZodArray<z.ZodString>
      >,
    ),
    /** Share of each limit a lane may use: background cannot eat the headroom interactive needs. */
    lanes: z.object(
      Object.fromEntries(LANES.map((l) => [l, z.number().gt(0).max(1)])) as Record<
        (typeof LANES)[number],
        z.ZodNumber
      >,
    ),
    /** Stay below the provider's published limits (their counting differs from ours). */
    safetyMargin: z.number().gt(0).max(1),
    breaker: z.object({
      failureThreshold: z.number().int().positive(),
      cooldownSeconds: z.number().int().positive(),
    }),
    userQuotas: z.object(
      Object.fromEntries(
        USER_QUOTA_ACTIONS.map((a) => [a, z.number().int().nonnegative()]),
      ) as Record<UserQuotaAction, z.ZodNumber>,
    ),
    /** With someone waiting (`interactive`), a slow provider gives way to the next after this. */
    interactiveTimeoutSeconds: z.number().positive(),
    cacheTtlSeconds: z.number().int().positive(),
  })
  .superRefine((config, ctx) => {
    for (const [purpose, ids] of Object.entries(config.routes)) {
      for (const id of ids) {
        if (!(id in config.providers)) {
          ctx.addIssue({
            code: 'custom',
            message: `route ${purpose} names unknown provider ${id}`,
          });
        }
      }
    }
  });
export type GatewayConfig = z.infer<typeof gatewayConfigSchema>;
export type ProviderConfig = z.infer<typeof providerSchema>;

/**
 * Free-tier ceilings as published at the time of writing; providers change them, so deployments
 * override through AI_CONFIG_PATH. Local providers have no limits.
 */
export const DEFAULT_GATEWAY_CONFIG: GatewayConfig = {
  providers: {
    groq_stt: {
      adapter: 'groq_stt',
      model: 'whisper-large-v3-turbo',
      local: false,
      limits: { rpm: 10, rpd: 100, audioSecondsPerDay: 7_200 },
    },
    local_stt: { adapter: 'whisper_cpp', model: 'whisper.cpp', local: true, limits: {} },
    gemini_lite: {
      adapter: 'gemini_llm',
      model: 'gemini-3.5-flash-lite',
      local: false,
      limits: { rpm: 15, rpd: 1000, tpm: 250_000 },
    },
    gemini_flash: {
      adapter: 'gemini_llm',
      model: 'gemini-3.8-flash',
      local: false,
      limits: { rpm: 10, rpd: 250, tpm: 250_000 },
    },
    groq_llm: {
      adapter: 'groq_llm',
      model: 'openai/gpt-oss-120b',
      local: false,
      limits: { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 },
    },
    // Small and fast, for tiny jobs such as rewriting an Ask follow-up (~300 tokens a call).
    groq_small: {
      adapter: 'groq_llm',
      model: 'openai/gpt-oss-20b',
      local: false,
      limits: { rpm: 10, rpd: 100, tpm: 8_000, tpd: 200_000 },
    },
    local_llm: { adapter: 'ollama_llm', model: 'llama3.1:8b', local: true, limits: {} },
    // Embeddings stay local (SPEC 15.2): diary text never goes to a provider for indexing.
    local_embed: {
      adapter: 'onnx_embed',
      model: 'Xenova/multilingual-e5-small',
      local: true,
      limits: {},
    },
    // Off by default: only servers too small for the local model route to it (ADR 0020).
    gemini_embed: {
      adapter: 'gemini_embed',
      model: 'gemini-embedding-2',
      local: false,
      limits: { rpm: 60, rpd: 1000 },
    },
  },
  routes: {
    transcribe: ['groq_stt', 'local_stt'],
    analyze: ['gemini_lite', 'groq_llm', 'local_llm'],
    rollup: ['gemini_lite', 'groq_llm', 'local_llm'],
    ask: ['gemini_flash', 'groq_llm'],
    embed: ['local_embed'],
    rewrite: ['groq_small', 'gemini_lite', 'local_llm'],
  },
  lanes: { interactive: 1, normal: 0.6, background: 0.3 },
  safetyMargin: 0.8,
  breaker: { failureThreshold: 3, cooldownSeconds: 300 },
  userQuotas: {
    ask: 20,
    reanalyze: 5,
    regenerate_summary: 5,
    audio_minutes: 60,
    video_minutes: 20,
  },
  interactiveTimeoutSeconds: 20,
  cacheTtlSeconds: 86_400,
};

type Json = Record<string, unknown>;

function isPlainObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Objects merge key by key; arrays and scalars replace. */
function merge(base: unknown, override: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(override)) return override;
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(override)) out[key] = merge(base[key], value);
  return out;
}

/** Defaults, overridden by the YAML file at `path` when given. Throws on an invalid result. */
export function loadGatewayConfig(path?: string): GatewayConfig {
  if (!path) return gatewayConfigSchema.parse(DEFAULT_GATEWAY_CONFIG);
  const override: unknown = parseYaml(readFileSync(path, 'utf8'));
  return gatewayConfigSchema.parse(merge(DEFAULT_GATEWAY_CONFIG, override ?? {}));
}

export const aiEnvSchema = z.object({
  AI_MODE: z.enum(['fake', 'real']).default('fake'),
  AI_CONFIG_PATH: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  LOCAL_WHISPER_URL: z.url().optional(),
  OLLAMA_URL: z.url().optional(),
  EMBEDDING_MODEL: z.string().optional(),
  /**
   * `local` runs the real embedding model in-process; `fake` uses hash vectors with no meaning.
   * Local embeddings cost no AI budget, so they may run while `AI_MODE` is `fake`. Defaults to
   * `local` in real mode and `fake` otherwise, so tests never download the model by accident.
   */
  EMBEDDING_MODE: z.enum(['fake', 'local']).optional(),
  /** Where the embedding model is downloaded to and loaded from. */
  EMBEDDING_CACHE_DIR: z.string().optional(),
});
export type AiEnv = z.infer<typeof aiEnvSchema>;
