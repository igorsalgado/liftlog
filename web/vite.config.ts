/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url'
import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { DEFAULT_APP_NAME } from './src/config'
import { pwaOptions } from './src/pwa'

// Bind mounts on Windows do not propagate inotify events into the container.
const usePolling =
  process.env.CHOKIDAR_USEPOLLING === 'true' || process.env.VITE_USE_POLLING === 'true'

export default defineConfig(({ mode }) => {
  const appName = loadEnv(mode, process.cwd(), 'VITE_').VITE_APP_NAME || DEFAULT_APP_NAME

  return {
    plugins: [vue(), VitePWA(pwaOptions(appName))],
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
    },
    build: {
      rollupOptions: {
        output: {
          // Vendor code changes rarely: separate chunks keep it cached across app releases.
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined
            if (id.includes('/vant/')) return 'vendor-vant'
            if (id.includes('/dexie/')) return 'vendor-dexie'
            if (/\/node_modules\/(vue|@vue|vue-router|pinia)\//.test(id)) return 'vendor-vue'
            return undefined
          },
        },
      },
    },
    server: {
      host: true,
      port: 5173,
      watch: usePolling ? { usePolling: true } : undefined,
      proxy: {
        '/api': {
          target: process.env.API_PROXY_TARGET ?? 'http://localhost:8000',
          changeOrigin: true,
        },
      },
    },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.spec.ts'],
      server: { deps: { inline: ['vant'] } },
    },
  }
})
