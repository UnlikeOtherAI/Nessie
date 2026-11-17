import { defineConfig } from 'vite'
import adminConfig from '../../vite.config'

// This suite needs only its two real UI entry points, not every HTML fixture.
export default defineConfig(async (environment) => {
  const config = await adminConfig(environment)
  return { ...config, optimizeDeps: { ...config.optimizeDeps,
    entries: ['e2e/models-home/index.html', 'e2e/debug-login/fixture.html'],
  } }
})
