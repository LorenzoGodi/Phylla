import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['phylla.svg'],
      manifest: {
        name: 'Phylla',
        short_name: 'Phylla',
        description: 'Albero filogenetico personale e local-first',
        theme_color: '#2f6f4e',
        background_color: '#eef0ec',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: '/phylla.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }
        ]
      },
      workbox: {
        navigateFallback: '/index.html',
        globPatterns: ['**/*.{js,css,html,svg,json}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/(api\.gbif\.org|api\.opentreeoflife\.org)\//,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'phylla-science-lookups',
              networkTimeoutSeconds: 8,
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 }
            }
          }
        ]
      }
    })
  ],
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          react: ['react', 'react-dom', 'zustand'],
          flow: ['@xyflow/react'],
          storage: ['dexie', 'dexie-react-hooks', 'dexie-export-import'],
          validation: ['zod']
        }
      }
    }
  }
});
