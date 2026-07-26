import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'fs'

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

export default defineConfig(() => {
  const proxyConfig: Record<string, object> = {
    '/bff': {
      target: process.env.BFF_DEV_TARGET || 'http://127.0.0.1:3000',
      changeOrigin: false,
    },
  }

  return {
    plugins: [react()],
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __DEV_PROXY_CONFIG__: 'null',
    },
    server: {
      host: true,
      proxy: proxyConfig,
    },
  }
})
