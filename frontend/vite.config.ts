import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import * as path from 'path';
import tsconfigPaths from 'vite-tsconfig-paths';
import svgrPlugin from 'vite-plugin-svgr';
import { VitePWA } from 'vite-plugin-pwa';

const apiProxy = {
  target: process.env.API_PROXY_TARGET || 'http://localhost:8000',
  changeOrigin: true,
};

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tsconfigPaths(),
    svgrPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'icon-192x192.jpg', 'icon-512x512.jpg'],
      manifest: {
        name: 'FormFlex - 스마트 설문 빌더',
        short_name: 'FormFlex',
        description: '설문지 작성, 배포, 분석을 쉽게 할 수 있는 스마트 폼 빌더',
        start_url: '/',
        display: 'standalone',
        background_color: '#f8faf8',
        theme_color: '#6B8E6B',
        orientation: 'portrait-primary',
        scope: '/',
        lang: 'ko',
        icons: [
          {
            src: '/icon-192x192.jpg',
            sizes: '192x192',
            type: 'image/jpeg',
            purpose: 'any maskable',
          },
          {
            src: '/icon-512x512.jpg',
            sizes: '512x512',
            type: 'image/jpeg',
            purpose: 'any maskable',
          },
        ],
        categories: ['business', 'productivity'],
        shortcuts: [
          {
            name: '새 설문 만들기',
            short_name: '새 설문',
            description: '새로운 설문지 작성',
            url: '/create',
          },
          {
            name: '대시보드',
            short_name: '대시보드',
            description: '내 설문 관리',
            url: '/myform',
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024, // 3 MB
        globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff,woff2}'],
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/api\./i,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24, // 24 hours
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\./i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'font-cache',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /\.(?:png|jpg|jpeg|svg|gif|webp)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'image-cache',
              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
              },
            },
          },
        ],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api/, /^\/offline\.html/],
      },
      devOptions: {
        enabled: true,
      },
    }),
  ],
  // 화면은 항상 /api 로 부른다 → 여기서 실제 API 로 넘긴다 (배포에서는 vercel.json 이 같은 일을 함).
  // API_PROXY_TARGET 예: https://xxxx.execute-api.ap-northeast-2.amazonaws.com (/api 앞까지). 기본값은 로컬 Express(8000).
  server: {
    port: 3001,
    host: true,
    proxy: { '/api': apiProxy },
  },
  preview: {
    proxy: { '/api': apiProxy },
  },
  define: {
    ...(process.env.NODE_ENV === 'development' ? { global: 'window' } : {}),
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    commonjsOptions: {
      include: [/node_modules/],
      extensions: ['.js', '.cjs'],
      strictRequires: true,
      transformMixedEsModules: true,
    },
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-query': ['@tanstack/react-query'],
          'vendor-charts': ['apexcharts', 'react-apexcharts'],
          'vendor-pdf': ['html2canvas', 'jspdf'],
          'vendor-motion': ['framer-motion'],
          'vendor-mui': ['@mui/material', '@mui/system', '@mui/base', '@mui/styled-engine'],
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
