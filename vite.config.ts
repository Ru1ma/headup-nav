import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    watch: { ignored: ['**/.webview2/**', '**/.tmp/**', '**/sim/**', '**/dist/**', '**/shots/**'] },
  },
  build: { target: 'esnext', outDir: 'dist', emptyOutDir: true },
})
