import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import type { StorageConfig } from '../storage-config';

const ACCESS_KEY = 'lifebook-test';
const SECRET_KEY = 'lifebook-test-secret';

const S3_IDENTITIES = JSON.stringify({
  identities: [
    {
      name: 'test',
      credentials: [{ accessKey: ACCESS_KEY, secretKey: SECRET_KEY }],
      actions: ['Admin', 'Read', 'Write', 'List', 'Tagging'],
    },
  ],
});

export interface TestStorage {
  /** Env-style settings for the container; pick a bucket per test file. */
  env: (bucket: string) => Record<keyof StorageConfig, string>;
  config: (bucket: string) => StorageConfig;
  stop: () => Promise<void>;
}

/** An S3-compatible server (SeaweedFS, as in local development) for integration tests. */
export async function startTestStorage(): Promise<TestStorage> {
  const container: StartedTestContainer = await new GenericContainer('chrislusf/seaweedfs:4.57')
    .withCopyContentToContainer([{ content: S3_IDENTITIES, target: '/etc/seaweedfs/s3.json' }])
    .withCommand(['server', '-dir=/data', '-s3', '-s3.config=/etc/seaweedfs/s3.json'])
    .withExposedPorts(8333)
    .withWaitStrategy(Wait.forHttp('/', 8333).forStatusCode(403))
    .withStartupTimeout(120_000)
    .start();
  const endpoint = `http://${container.getHost()}:${String(container.getMappedPort(8333))}`;
  const env = (bucket: string) => ({
    S3_ENDPOINT: endpoint,
    S3_PUBLIC_ENDPOINT: endpoint,
    S3_REGION: 'auto',
    S3_BUCKET: bucket,
    S3_ACCESS_KEY_ID: ACCESS_KEY,
    S3_SECRET_ACCESS_KEY: SECRET_KEY,
    S3_FORCE_PATH_STYLE: 'true',
  });
  return {
    env,
    config: (bucket) => ({ ...env(bucket), S3_FORCE_PATH_STYLE: true }),
    stop: async () => {
      await container.stop();
    },
  };
}
