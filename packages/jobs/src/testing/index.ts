import { GenericContainer, type StartedTestContainer } from 'testcontainers';

export interface TestRedis {
  url: string;
  container: StartedTestContainer;
  stop: () => Promise<void>;
}

/** A throwaway Redis for integration tests. */
export async function startTestRedis(): Promise<TestRedis> {
  const container = await new GenericContainer('redis:7-alpine').withExposedPorts(6379).start();
  return {
    url: `redis://${container.getHost()}:${String(container.getMappedPort(6379))}`,
    container,
    stop: async () => {
      await container.stop();
    },
  };
}
