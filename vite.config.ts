import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

// GitHub Pages serves the app from /<repo>/, so the deploy workflow sets the base path;
// local and Android builds serve from the root.
const pkg = JSON.parse(readFileSync(new URL('package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  // The built-in airport list is one lazily loaded ~700 kB chunk.
  build: { chunkSizeWarningLimit: 800 },
  // Shown in Settings: the app version, and the CI run number (also the APK versionCode), commit and build date.
  define: {
    __VERSION__: JSON.stringify(pkg.version.replace(/\.0$/, '')),
    __BUILD__: JSON.stringify(
      process.env.GITHUB_RUN_NUMBER
        ? `${process.env.GITHUB_RUN_NUMBER} · ${process.env.GITHUB_SHA?.slice(0, 7)} · ${new Date().toISOString().slice(0, 10)}`
        : 'dev',
    ),
  },
  plugins: [
    react(),
    VitePWA({
      injectRegister: false,
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Trips',
        short_name: 'Trips',
        description: 'Log transport trips and see statistics',
        theme_color: '#0f766e',
        background_color: '#ffffff',
        display: 'standalone',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
      },
    }),
  ],
  test: {
    environment: 'node',
    setupFiles: ['./src/test-setup.ts'],
  },
})
