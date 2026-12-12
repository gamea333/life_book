import { spawn } from 'node:child_process';
import { JobError } from '../../runtime/job-errors';

export interface ToolResult {
  /** Exit code; null when the tool was ended by a signal. */
  code: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
}

export interface RunToolOptions {
  timeoutMs: number;
  /** Output beyond this is dropped (the tool is not trusted to stay small). */
  maxStdoutBytes?: number;
}

/**
 * Runs an external tool without a shell and waits for it. Resolves with the exit status even when
 * it is non-zero; rejects with a retryable JobError if the tool cannot start or runs out of time.
 * Standard error is discarded: media tools echo file metadata, which must not reach logs.
 */
export function runTool(
  binary: string,
  args: string[],
  { timeoutMs, maxStdoutBytes = 1024 * 1024 }: RunToolOptions,
): Promise<ToolResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = [];
    let size = 0;
    child.stdout.on('data', (chunk: Buffer) => {
      if (size < maxStdoutBytes) chunks.push(chunk);
      size += chunk.length;
    });
    child.stderr.resume();

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);

    child.once('error', (error) => {
      clearTimeout(timer);
      reject(
        new JobError('MEDIA_TOOL_UNAVAILABLE', `Could not run ${binary}`, false, { cause: error }),
      );
    });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(
          new JobError(
            'MEDIA_TOOL_TIMEOUT',
            `${binary} ran for over ${String(timeoutMs / 1000)} s`,
          ),
        );
        return;
      }
      resolve({ code, signal, stdout: Buffer.concat(chunks).toString('utf8') });
    });
  });
}
