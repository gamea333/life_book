import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aiEnvSchema, DEFAULT_GATEWAY_CONFIG, loadGatewayConfig } from './config';

function yamlFile(text: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'ai-config-')), 'ai.yaml');
  writeFileSync(path, text);
  return path;
}

describe('gateway config', () => {
  it('the defaults are valid and embeddings route only to local providers', () => {
    const config = loadGatewayConfig();
    expect(config.routes.embed.every((id) => config.providers[id]?.local)).toBe(true);
    expect(config.lanes.interactive).toBeGreaterThan(config.lanes.background);
  });

  it('merges a YAML override into the defaults', () => {
    const config = loadGatewayConfig(
      yamlFile(
        'safetyMargin: 0.5\nuserQuotas:\n  ask: 3\nproviders:\n  groq_llm:\n    limits:\n      rpm: 5\n',
      ),
    );
    expect(config.safetyMargin).toBe(0.5);
    expect(config.userQuotas.ask).toBe(3);
    expect(config.userQuotas.reanalyze).toBe(DEFAULT_GATEWAY_CONFIG.userQuotas.reanalyze);
    expect(config.providers.groq_llm?.limits.rpm).toBe(5);
    expect(config.providers.groq_llm?.model).toBe(DEFAULT_GATEWAY_CONFIG.providers.groq_llm?.model);
  });

  it('rejects a route that names an unknown provider', () => {
    expect(() => loadGatewayConfig(yamlFile('routes:\n  ask: [nope]\n'))).toThrow(
      /unknown provider/,
    );
  });

  it('defaults to fake mode', () => {
    expect(aiEnvSchema.parse({}).AI_MODE).toBe('fake');
  });
});
