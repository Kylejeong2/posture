import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
  preload: {},
  renderer: {
    plugins: [react()],
    build: {
      rollupOptions: {
        input: {
          widget: resolve(import.meta.dirname, 'src/renderer/widget.html'),
          overlay: resolve(import.meta.dirname, 'src/renderer/overlay.html')
        }
      }
    }
  }
})
