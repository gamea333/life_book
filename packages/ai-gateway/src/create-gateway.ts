import type { Database } from '@lifebook/db';
import type { Logger } from '@lifebook/observability';
import type { Redis } from 'ioredis';
import type { Clock } from './clock';
import { aiEnvSchema, loadGatewayConfig, type AiEnv } from './config';
import { databaseConsent } from './consent';
import { AiGateway } from './gateway';
import { buildProviders } from './providers/registry';
import type { FetchLike } from './providers/http';
import { DatabaseUsageSink } from './usage';
import { systemClock } from './clock';

export interface CreateGatewayOptions {
  redis: Redis;
  db: Database;
  /** Process environment (or a subset); parsed with aiEnvSchema. */
  env: Record<string, unknown>;
  logger?: Pick<Logger, 'warn' | 'info'>;
  clock?: Clock;
  /** Real mode only; tests inject a stub so adapters can be exercised without the network. */
  fetch?: FetchLike;
}

/** Wires config, providers, accounting and consent. `AI_MODE` defaults to `fake`. */
export function createGateway(options: CreateGatewayOptions): AiGateway {
  const env: AiEnv = aiEnvSchema.parse(options.env);
  const config = loadGatewayConfig(env.AI_CONFIG_PATH);
  const { providers, controls } = buildProviders(config, env, options.fetch);
  const clock = options.clock ?? systemClock;
  return new AiGateway({
    config,
    env,
    providers,
    controls,
    redis: options.redis,
    usage: new DatabaseUsageSink(options.db, clock),
    consent: databaseConsent(options.db),
    clock,
    ...(options.logger && { logger: options.logger }),
  });
}
