import js from '@eslint/js'
import prettier from 'eslint-config-prettier'
import hooks from 'eslint-plugin-react-hooks'
import refresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const zodBan = {
  regex: '^zod($|/)',
  message: 'Import z from src/domain/zod.ts, which turns off code generation.',
}

// A later block replaces an earlier one, so every folder's restrictions go through this.
const imports = (...patterns) => ({
  '@typescript-eslint/no-restricted-imports': ['error', { patterns: [zodBan, ...patterns] }],
})

const only = (allowed, message) => ({ regex: `^(?!${allowed})`, message })

const climbs = (levels) => ({
  regex: `^(\\./)*(\\.\\.(/|$)){${levels},}`,
  message: 'Stay inside this folder. Reach other folders through the @/ alias.',
})

// Relative paths that name another layer would slip past the @/ patterns.
const relativeLayer = {
  regex: '^(\\./)*(\\.\\./)+(app|data|domain|engines|features|shared)($|/)',
  message: 'Reach other folders through the @/ alias.',
}

const domainOnly = only('\\.|@/domain($|/)', 'src/domain imports zod only.')
const engineOnly = only('\\.|@/domain($|/)', 'Engines import src/domain only.')
const dataOnly = only('\\.|@/(domain|data)($|/)|dexie($|/)', 'src/data imports src/domain and dexie only.')

const appPatterns = [{ regex: '^@/engines($|/)', message: 'The app reaches engines through a feature.' }, relativeLayer]

const sharedPatterns = [
  { regex: '^@/(app|data|engines|features)($|/)|^dexie($|/|-)', message: 'src/shared imports src/domain only.' },
  relativeLayer,
]

const screenPatterns = [
  { regex: '^@/(app|data|features)($|/)', message: 'Screens use their services, src/shared and src/domain.' },
  { regex: '^dexie($|/|-)', message: 'Only src/data and feature services reach storage.' },
  {
    regex: '^@/engines($|/)',
    allowTypeImports: true,
    message: 'Screens may import engine types only. Call engines from a service.',
  },
  relativeLayer,
]

const servicePatterns = [
  { regex: '^@/(app|features)($|/)', message: 'A feature never imports the app or another feature.' },
  { regex: '^dexie($|/)', message: 'Services reach storage through src/data.' },
]

const noOpeningCents = [
  'MemberExpression[property.name="openingCents"]',
  'MemberExpression[property.value="openingCents"]',
  'ObjectPattern > Property[key.name="openingCents"]',
  'ObjectPattern > Property[key.value="openingCents"]',
].map((selector) => ({ selector, message: 'Read account balances through src/domain/plan.ts.' }))

const noDynamicImport = { selector: 'ImportExpression', message: 'Use a static import, so the boundary rules apply.' }

const pureRules = {
  'no-restricted-globals': [
    'error',
    'Date',
    'globalThis',
    ...Object.keys(globals.browser).filter((name) => !(name in globals.builtin)),
  ],
  'no-restricted-properties': ['error', { object: 'Math', property: 'random', message: 'Results must be repeatable.' }],
}

// A file may climb up to the root of its module, and no further. `below` counts the folders between that root and `folder`.
const moduleBlocks = (folder, patterns, rules = {}, below = 0) => [
  { files: [`${folder}/**/*.{ts,tsx}`], rules: { ...imports(...patterns), ...rules } },
  ...[0, 1, 2, 3].map((depth) => ({
    files: [`${folder}/${'*/'.repeat(depth)}*.{ts,tsx}`],
    rules: { ...imports(...patterns, climbs(depth + below + 1)), ...rules },
  })),
]

export default defineConfig(
  globalIgnores(['dist', 'coverage', 'playwright-report', 'test-results', '**/.*/']),
  js.configs.recommended,
  tseslint.configs.recommended,
  hooks.configs.flat.recommended,
  { files: ['src/**/*.tsx'], extends: [refresh.configs.vite] },
  { files: ['*.{js,ts}', 'scripts/**', 'tests/**'], languageOptions: { globals: globals.node } },
  { files: ['public/**/*.js'], languageOptions: { globals: globals.browser } },

  { files: ['**/*.{ts,tsx,js,mjs}'], rules: imports() },
  { files: ['src/**/*.{ts,tsx}'], rules: { 'no-restricted-syntax': ['error', ...noOpeningCents] } },
  { files: ['src/app/**/*.{ts,tsx}'], rules: imports(...appPatterns) },
  { files: ['src/shared/**/*.{ts,tsx}'], rules: imports(...sharedPatterns) },
  { files: ['src/data/**/*.{ts,tsx}'], rules: imports(dataOnly, relativeLayer) },

  ...moduleBlocks('src/domain', [domainOnly], pureRules),
  {
    files: ['src/domain/zod.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        { patterns: [only('zod($|/)|\\./|@/domain($|/)', 'src/domain imports zod only.')] },
      ],
    },
  },
  { files: ['src/engines/**/*.{ts,tsx}'], rules: { ...imports(engineOnly, relativeLayer), ...pureRules } },
  ...moduleBlocks('src/engines/*', [engineOnly], pureRules),
  {
    files: ['src/{domain,engines}/**/*.{ts,tsx}'],
    rules: { 'no-restricted-syntax': ['error', ...noOpeningCents, noDynamicImport] },
  },
  { files: ['src/domain/plan.ts'], rules: { 'no-restricted-syntax': ['error', noDynamicImport] } },

  ...moduleBlocks('src/features/*', screenPatterns),
  ...moduleBlocks('src/features/*/services', servicePatterns, {}, 1),

  prettier,
)
