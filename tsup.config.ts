import { defineConfig } from 'tsup';

// Dependencies stay external: npx installs them from package.json.
export default defineConfig({
  entry: ['src/index.ts'],
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  splitting: false,
});
