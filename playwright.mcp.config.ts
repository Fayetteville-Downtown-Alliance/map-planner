import { defineConfig } from '@playwright/test'

const baseURL = 'http://127.0.0.1:8791'
export default defineConfig({
  testDir: './tests/mcp',
  outputDir: './test-results/mcp',
  workers: 1,
  reporter: 'list',
  use: { baseURL },
  webServer: {
    command: 'npm run dev:mcp',
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
