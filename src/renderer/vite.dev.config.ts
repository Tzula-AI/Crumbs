import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const root = import.meta.dirname

export default defineConfig({
  root,
  plugins: [react()],
  resolve: { alias: { '@': resolve(root, 'src'), '@shared': resolve(root, '../shared') } },
  server: { host: '127.0.0.1', port: 5199, strictPort: true },
  build: { rollupOptions: { input: resolve(root, 'library.html') } }
})
