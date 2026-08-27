import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        legacyProposal: 'legacy-proposal.html',
        support: 'support.js',
      },
      output: {
        entryFileNames: (chunk) => chunk.name === 'support' ? 'support.js' : 'assets/[name]-[hash].js',
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
  },
});
