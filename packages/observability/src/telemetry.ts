import { getNodeAutoInstrumentations } from '@opentelemetry/auto-instrumentations-node';
import { NodeSDK } from '@opentelemetry/sdk-node';

export interface TelemetryConfig {
  serviceName: string;
  /** OTLP endpoint. When absent, telemetry is disabled (default in local dev and tests). */
  endpoint?: string | undefined;
}

/**
 * Starts OpenTelemetry tracing when an OTLP endpoint is configured.
 * Request/response bodies are never captured. Returns a shutdown function.
 */
export function startTelemetry({ serviceName, endpoint }: TelemetryConfig): () => Promise<void> {
  if (!endpoint) return () => Promise.resolve();

  process.env.OTEL_SERVICE_NAME ??= serviceName;
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??= endpoint;

  const sdk = new NodeSDK({
    instrumentations: [
      getNodeAutoInstrumentations({
        '@opentelemetry/instrumentation-fs': { enabled: false },
      }),
    ],
  });
  sdk.start();
  return () => sdk.shutdown();
}
