import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

const alias = { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') }

const contentPolicy: Plugin = {
  name: 'content-policy',
  apply: 'build',
  transformIndexHtml: () => [{
    tag: 'meta',
    injectTo: 'head-prepend',
    attrs: {
      'http-equiv': 'Content-Security-Policy',
      content: "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' media: blob:; img-src 'self' media: data: blob: https:; font-src 'self' data:; connect-src 'self' media:"
    }
  }]
}

export default defineConfig({
  main: {
    resolve: { alias },
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts'), 'reader-page': resolve('src/main/local/page/main.ts') } } }
  },
  preload: { resolve: { alias }, build: { rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    root: 'src/renderer',
    resolve: { alias },
    plugins: [react(), contentPolicy],
    build: { rollupOptions: { input: { library: resolve('src/renderer/library.html'), capture: resolve('src/renderer/capture.html') } } }
  }
})
