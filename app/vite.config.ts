import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  define: {
    // Shown in Settings so students can tell which version they have.
    __BUILD_ID__: JSON.stringify(new Date().toISOString().slice(0, 16).replace('T', ' ')),
  },
  plugins: [
    react(),
    VitePWA({
      // Our own service worker (src/sw.ts): download progress and an "Update now" prompt.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectRegister: false,
      includeAssets: ['favicon.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'TC Trainer',
        short_name: 'TC Trainer',
        description: 'Traditional Chinese (Taiwan Mandarin) vocabulary practice with spaced repetition',
        lang: 'en',
        start_url: '.',
        display: 'standalone',
        background_color: '#f6f4ef',
        theme_color: '#b3261e',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      injectManifest: {
        // The app itself. Each book's audio and stroke data are downloaded
        // separately, only for the books a student chooses (public/books.json).
        globPatterns: ['**/*.{js,css,html,png,svg}', '*.json', 'audio/*.json', 'lessons/index.json'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        // A classic script, which every browser accepts as a service worker.
        rollupFormat: 'iife',
      },
    }),
  ],
})
