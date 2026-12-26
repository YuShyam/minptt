import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'node:fs';
import path from 'node:path';

const isMobileBuild = process.env.VITE_MOBILE_BUILD === '1';
const pkgVersion = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'),
).version;

export default defineConfig({
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(
      process.env.VITE_APP_VERSION || pkgVersion,
    ),
  },
  plugins: [
    react(),
    tailwindcss(),
    ...(!isMobileBuild
      ? [
          VitePWA({
            registerType: 'autoUpdate',
            includeAssets: [
              'favicon.svg',
              'icons/icon-192.png',
              'icons/icon-512.png',
              'icons/icon-maskable-512.png',
              'icons/apple-touch-icon.png',
            ],
            manifest: {
              name: 'MinPtt — 純淨無廣告 PTT',
              short_name: 'MinPtt',
              description: '零廣告、開源跨平台 PTT 瀏覽與互動 PWA（支援 Web / Android / iOS / 平板）',
              theme_color: '#0b0f17',
              background_color: '#0b0f17',
              display: 'standalone',
              orientation: 'any',
              start_url: '/',
              scope: '/',
              lang: 'zh-Hant-TW',
              categories: ['social', 'news', 'utilities'],
              icons: [
                {
                  src: '/icons/icon-192.png',
                  sizes: '192x192',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/icons/icon-512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'any',
                },
                {
                  src: '/icons/icon-maskable-512.png',
                  sizes: '512x512',
                  type: 'image/png',
                  purpose: 'maskable',
                },
              ],
            },
            workbox: {
              globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
              navigateFallback: '/index.html',
              navigateFallbackDenylist: [
                /^\/api\//,
                /^\/sw\.js$/,
                /^\/workbox-.*\.js$/,
                /^\/manifest\.webmanifest$/,
              ],
              runtimeCaching: [
                {
                  urlPattern: /^\/api\/boards\//,
                  handler: 'NetworkFirst',
                  options: {
                    cacheName: 'minptt-api-cache',
                    networkTimeoutSeconds: 6,
                    expiration: {
                      maxEntries: 60,
                      maxAgeSeconds: 60 * 10,
                    },
                  },
                },
              ],
            },
            devOptions: {
              enabled: false,
            },
          }),
        ]
      : []),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api/ws': {
        target: 'http://127.0.0.1:3001',
        ws: true,
        changeOrigin: true,
      },
      '/api': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
});
