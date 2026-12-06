// @ts-check
import eslint from '@eslint/js';
import { defineConfig } from 'eslint/config';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

/**
 * Architecture boundary: the domain engine must stay framework-agnostic and testable
 * without HTTP, a database or a browser (assessment §1, ARC-002).
 *
 * Patterns use gitignore-style matching, so `**\/infrastructure/**` catches both
 * relative imports (`../../infrastructure/x.js`) and any aliased/absolute form.
 * Further layer rules (e.g. application -> api) are added as those folders are introduced.
 */
const DOMAIN_FORBIDDEN_PACKAGES = {
  group: [
    'express',
    'express/**',
    '@prisma/**',
    'prisma',
    'prisma/**',
    'pg',
    'pg/**',
    'supertest',
    'swagger-ui-express',
    'pino',
    'pino-http',
    'http',
    'https',
    'node:http',
    'node:https',
    'react',
    'react/**',
    'react-dom',
    'react-dom/**',
    'next',
    'next/**',
  ],
  message:
    'The domain layer must stay framework-agnostic: no HTTP, database, logging or UI dependencies.',
};

const DOMAIN_FORBIDDEN_LAYERS = {
  group: [
    '**/infrastructure',
    '**/infrastructure/**',
    '**/application',
    '**/application/**',
    '**/api',
    '**/api/**',
    '**/frontend',
    '**/frontend/**',
    '**/generated/**',
  ],
  message:
    'The domain layer must not import outer layers (application, infrastructure, api) or frontend code.',
};

export default defineConfig(
  {
    ignores: ['dist/**', 'coverage/**', 'node_modules/**'],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    files: ['src/domain/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [DOMAIN_FORBIDDEN_PACKAGES, DOMAIN_FORBIDDEN_LAYERS] },
      ],
    },
  },
  prettierConfig,
);
