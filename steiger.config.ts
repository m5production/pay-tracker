import fsd from '@feature-sliced/steiger-plugin';
import { defineConfig } from 'steiger';

export default defineConfig([
  ...fsd.configs.recommended,
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/generated/**',
      '**/*.generated.*',
      '**/__mocks__/**',
    ],
  },
  {
    files: ['./apps/web/src/shared/**'],
    rules: {
      'fsd/public-api': 'off',
    },
  },
]);
