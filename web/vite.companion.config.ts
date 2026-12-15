import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// An isolated voice entry: no service worker, general login, terminal or background sync.
export default defineConfig({
    plugins: [react()],
    resolve: { alias: { '@': resolve(__dirname, 'src') } },
    define: { __APP_VERSION__: JSON.stringify('voice') },
    build: {
        outDir: 'dist/voice',
        assetsInlineLimit: 0,
        rollupOptions: { input: resolve(__dirname, 'companion.html') }
    }
})
