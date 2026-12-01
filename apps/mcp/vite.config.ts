import { cloudflare } from '@cloudflare/vite-plugin'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [cloudflare({ persistState: false })],
  server: { host: '127.0.0.1', port: 8791, strictPort: true },
})
