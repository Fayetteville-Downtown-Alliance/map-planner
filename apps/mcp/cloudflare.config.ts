import { defineConfig, defineWorker } from 'cf/config'
import * as entrypoint from './src/index.ts' with { type: 'cf-worker' }

export default defineConfig({
  worker: defineWorker({
    name: 'map-planner-mcp-local',
    entrypoint,
    compatibilityDate: '2026-11-09',
    compatibilityFlags: ['nodejs_compat'],
    workersDev: false,
    previewUrls: false,
  }),
})
