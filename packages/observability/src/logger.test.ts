import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, redactUrl, serializeRequest } from './logger';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  it('redacts diary content and credentials', () => {
    const { lines, stream } = capture();
    const logger = createLogger({ service: 'test', level: 'info' }, stream);

    logger.info(
      {
        entry: { id: 'e1', content: 'my secret diary page', transcript: 'spoken words' },
        body: { password: 'hunter2', refreshToken: 'rt' },
        req: { headers: { authorization: 'Bearer abc', cookie: 'sid=1' } },
      },
      'saving entry',
    );

    const output = lines.join('');
    expect(output).toContain('"id":"e1"');
    for (const secret of [
      'my secret diary page',
      'spoken words',
      'hunter2',
      'Bearer abc',
      'sid=1',
    ]) {
      expect(output).not.toContain(secret);
    }
  });
});

describe('request logging', () => {
  it('keeps playback tokens out of logged URLs', () => {
    expect(redactUrl('/v1/media/abc/stream?t=eyJhbGciOi.secret.sig')).toBe(
      '/v1/media/abc/stream?t=[REDACTED]',
    );
    expect(redactUrl('/v1/x?page=2&token=abc&sort=asc')).toBe(
      '/v1/x?page=2&token=[REDACTED]&sort=asc',
    );
    expect(redactUrl('/v1/diaries?limit=5')).toBe('/v1/diaries?limit=5');
  });

  it('logs the request without its credentials', () => {
    const { lines, stream } = capture();
    const logger = createLogger({ service: 'test', level: 'info' }, stream);
    logger.info(
      { req: { method: 'GET', url: '/v1/media/a/stream?t=SECRET', ip: '10.0.0.1' } },
      'incoming request',
    );
    expect(lines.join('')).not.toContain('SECRET');
    expect(serializeRequest({ method: 'GET', url: '/x?t=1', ip: '1.2.3.4' })).toMatchObject({
      method: 'GET',
      url: '/x?t=[REDACTED]',
      remoteAddress: '1.2.3.4',
    });
  });
});
