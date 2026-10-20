import { createLogger, createServer } from 'vite'
import { ADMIN_PORT, ADMIN_ROOT, ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'

/** The real admin Vite config and port resolver, with no unused HMR transport in a fixed headless fixture. */
export const startSiteAgentFixture = async () => {
  const running = await fetch(ADMIN_URL, { signal: AbortSignal.timeout(1000) }).catch(() => null)
  if (running) throw new Error(`Site agent fixture refuses to adopt the server at ${ADMIN_URL}`)
  const log = []
  const logger = createLogger('warn')
  const record = (message) => { log.push(String(message)); if (log.length > 100) log.shift() }
  const vite = await createServer({ root: ADMIN_ROOT,
    configFile: `${ADMIN_ROOT}/vite.config.ts`,
    customLogger: { ...logger, info: record, warn: record, error: record },
    optimizeDeps: { entries: ['e2e/site-agent-pilot/index.html', 'e2e/site-agent-pilot/global.html',
      'e2e/site-agent-pilot/frame.html'] },
    server: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true, hmr: false,
      proxy: { '/api': { target: API_URL } } },
  })
  try {
    await vite.listen()
    const health = await fetch(ADMIN_URL)
    if (health.status !== 200 || !(await health.text()).includes('@vite/client')) {
      throw new Error('The source fixture Vite server did not return its expected HTML')
    }
    return { output: () => log.join('\n'), close: () => vite.close() }
  } catch (error) {
    await vite.close()
    throw new Error(`${error.message}\n${log.join('\n').slice(-6000)}`, { cause: error })
  }
}
