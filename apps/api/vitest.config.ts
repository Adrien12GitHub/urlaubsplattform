import path from 'node:path';
import { config } from 'dotenv';
import { defineConfig } from 'vitest/config';

config({ path: path.resolve(import.meta.dirname, '../../.env'), quiet: true });

export default defineConfig({
  test: {
    globalSetup: ['./test/global-setup.ts'],
    // Alle Testdateien teilen sich eine Testdatenbank.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
