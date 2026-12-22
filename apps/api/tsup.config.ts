import { defineConfig } from 'tsup';

export default defineConfig({
  // `migrate` reads ../migrations next to dist (infra/render/Dockerfile copies them there).
  entry: { main: 'src/main.ts', migrate: '../../packages/db/src/migrate-cli.ts' },
  format: ['esm'],
  target: 'node26',
  platform: 'node',
  sourcemap: true,
  clean: true,
  // Workspace packages ship TypeScript source, so bundle them into the app.
  noExternal: [/^@lifebook\//],
  // Bundled CommonJS packages (such as pg) call require(), which an ES module only has through this.
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
