import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export type { Logger } from 'pino';

/** Field names that must never reach logs (docs/SPEC.md Section 14.9). */
const SENSITIVE_FIELDS = [
  'content',
  'text',
  'transcript',
  'summary',
  'password',
  'newPassword',
  'token',
  'accessToken',
  'refreshToken',
  'key',
];

/** Censors sensitive fields at the top level and up to two levels of nesting, plus auth headers. */
export const REDACT_PATHS = [
  ...SENSITIVE_FIELDS.flatMap((field) => [field, `*.${field}`, `*.*.${field}`]),
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
];

/** Query parameters that carry credentials (playback tokens); their values never reach logs. */
const SECRET_QUERY = /([?&](?:t|token|access_token)=)[^&#]*/gi;

export function redactUrl(url: string): string {
  return url.replace(SECRET_QUERY, '$1[REDACTED]');
}

/** The request shape Fastify logs; mirrors its default serializer, minus secrets in the URL. */
export interface LoggableRequest {
  method?: string;
  url?: string;
  host?: string;
  ip?: string;
  headers?: Record<string, string | string[] | undefined>;
  socket?: { remotePort?: number } | undefined;
}

export function serializeRequest(req: LoggableRequest) {
  return {
    method: req.method,
    url: req.url === undefined ? undefined : redactUrl(req.url),
    version: req.headers?.['accept-version'],
    host: req.host,
    remoteAddress: req.ip,
    remotePort: req.socket?.remotePort,
  };
}

export interface LoggerConfig {
  service: string;
  level: string;
  pretty?: boolean;
}

export function loggerOptions({ service, level, pretty = false }: LoggerConfig): LoggerOptions {
  return {
    level,
    base: { service },
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: { req: serializeRequest },
    ...(pretty && {
      transport: {
        target: 'pino-pretty',
        options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
      },
    }),
  };
}

export function createLogger(config: LoggerConfig, destination?: DestinationStream): Logger {
  return destination ? pino(loggerOptions(config), destination) : pino(loggerOptions(config));
}
