import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { FastifyAdapter } from '@bull-board/fastify';
import { QUEUE_NAMES, type JobQueues } from '@lifebook/jobs';
import Fastify, { type FastifyInstance } from 'fastify';

/**
 * Bull Board for inspecting, retrying and cleaning jobs. Development only: it has no
 * authentication, so it listens on the loopback interface and is never started in production.
 */
export async function startBullBoard(queues: JobQueues, port: number): Promise<FastifyInstance> {
  const serverAdapter = new FastifyAdapter();
  serverAdapter.setBasePath('/queues');
  createBullBoard({
    queues: QUEUE_NAMES.map((name) => new BullMQAdapter(queues.queue(name))),
    serverAdapter,
  });
  const app = Fastify();
  await app.register(serverAdapter.registerPlugin(), { prefix: '/queues' });
  await app.listen({ host: '127.0.0.1', port });
  return app;
}
