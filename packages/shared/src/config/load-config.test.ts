import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ConfigError, baseEnvSchema, loadConfig } from './load-config';

const schema = baseEnvSchema.extend({
  PORT: z.coerce.number().int().positive(),
  DATABASE_URL: z.url(),
});

describe('loadConfig', () => {
  it('parses and coerces valid env', () => {
    const config = loadConfig(schema, { PORT: '4000', DATABASE_URL: 'postgres://localhost/db' });
    expect(config.PORT).toBe(4000);
    expect(config.NODE_ENV).toBe('development');
  });

  it('treats empty values as unset', () => {
    const config = loadConfig(schema, {
      PORT: '4000',
      DATABASE_URL: 'postgres://localhost/db',
      OTEL_EXPORTER_OTLP_ENDPOINT: '',
      LOG_LEVEL: '',
    });
    expect(config.OTEL_EXPORTER_OTLP_ENDPOINT).toBeUndefined();
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('names every invalid variable in one error', () => {
    expect(() => loadConfig(schema, { PORT: 'abc' })).toThrow(ConfigError);
    try {
      loadConfig(schema, { PORT: 'abc' });
    } catch (error) {
      expect((error as Error).message).toMatch(/PORT/);
      expect((error as Error).message).toMatch(/DATABASE_URL/);
    }
  });
});
