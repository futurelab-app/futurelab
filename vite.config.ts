import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'
import pkg from './package.json' with { type: 'json' }

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

// Build only: the dev server needs inline scripts and styles for hot reload.
function contentSecurityPolicy(): Plugin {
  return {
    name: 'csp',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: () => [
        { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
      ],
    },
  }
}

const icon = (name: string, size: number, purpose?: 'maskable') => ({
  src: `./icons/${name}.png`,
  sizes: `${size}x${size}`,
  type: 'image/png',
  purpose,
})

// New versions wait for all tabs to close: a reload must never happen on its own.
const installable = () =>
  VitePWA({
    registerType: 'prompt',
    injectRegister: false,
    // No id: it would resolve against the host's root, and the default is the start address.
    manifest: {
      name: 'FutureLab',
      short_name: 'FutureLab',
      description: 'A private, local-first planner for financial independence and retirement.',
      start_url: './',
      scope: './',
      background_color: '#FAF9FB',
      theme_color: '#FAF9FB',
      icons: [icon('icon-192', 192), icon('icon-512', 512), icon('maskable-512', 512, 'maskable')],
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png,woff2,webmanifest}'],
      cleanupOutdatedCaches: true,
      cacheId: 'futurelab',
    },
  })

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), installable(), contentSecurityPolicy()],
  define: { 'import.meta.env.VITE_APP_VERSION': JSON.stringify(process.env.VITE_APP_VERSION ?? pkg.version) },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    assetsInlineLimit: 0,
    // The timing page is a second entry. Nothing in the app links to it.
    rolldownOptions: { input: { index: 'index.html', bench: 'bench.html' } },
  },
  test: {
    projects: [
      { extends: true, test: { name: 'node', environment: 'node', include: ['tests/unit/**/*.test.ts'] } },
      {
        extends: true,
        test: {
          name: 'dom',
          environment: 'jsdom',
          include: ['tests/unit/**/*.test.tsx'],
          setupFiles: ['tests/unit/setup.ts'],
        },
      },
    ],
  },
})
