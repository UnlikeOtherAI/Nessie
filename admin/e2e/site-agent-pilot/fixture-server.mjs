import { mkdir, mkdtemp } from 'node:fs/promises'
import { resolve, relative, isAbsolute } from 'node:path'
import { build, createLogger, preview } from 'vite'
import { ADMIN_PORT, ADMIN_ROOT, ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'

/** Build only the explicit source fixture entries; ordinary admin bundles never include them. */
export const startSiteAgentFixture = async () => {
  const running = await fetch(ADMIN_URL, { signal: AbortSignal.timeout(1000) }).catch(() => null)
  if (running) throw new Error(`Site agent fixture refuses to adopt the server at ${ADMIN_URL}`)
  const directory = process.env.SITE_AGENT_PILOT_EVIDENCE_DIR
  if (!directory) throw new Error('Set SITE_AGENT_PILOT_EVIDENCE_DIR outside the worktree.')
  const evidence = resolve(directory)
  const path = relative(REPO_ROOT, evidence)
  if (!path || (!path.startsWith('..') && !isAbsolute(path))) throw new Error('Unsafe fixture output path')
  await mkdir(evidence, { recursive: true })
  const output = await mkdtemp(resolve(evidence, 'source-fixture-'))
  const log = []
  const logger = createLogger('warn')
  const record = (message) => { log.push(String(message)); if (log.length > 100) log.shift() }
  const config = { root: ADMIN_ROOT, configFile: `${ADMIN_ROOT}/vite.config.ts`,
    customLogger: { ...logger, info: record, warn: record, error: record },
    // Production transforms handle Router's dynamic-import helpers without
    // loading Vite's client, which always opens a development WebSocket.
    build: { outDir: output, emptyOutDir: false, minify: false, sourcemap: false, reportCompressedSize: false,
      rollupOptions: { input: {
        pilot: resolve(ADMIN_ROOT, 'e2e/site-agent-pilot/index.html'),
        global: resolve(ADMIN_ROOT, 'e2e/site-agent-pilot/global.html'),
        frame: resolve(ADMIN_ROOT, 'e2e/site-agent-pilot/frame.html'),
        workbook: resolve(ADMIN_ROOT, 'e2e/site-agent-pilot/workbook.html'),
      } } },
    preview: { host: '127.0.0.1', port: ADMIN_PORT, strictPort: true,
      proxy: { '/api': { target: API_URL } } },
  }
  let vite
  try {
    await build(config)
    vite = await preview(config)
    const health = await fetch(`${ADMIN_URL}/e2e/site-agent-pilot/frame.html`)
    const html = await health.text()
    if (health.status !== 200 || !html.includes('/assets/') || html.includes('/@vite/client')) {
      throw new Error('The source fixture preview did not return its expected compiled HTML')
    }
    return { output: () => log.join('\n'), close: () => vite.close() }
  } catch (error) {
    await vite?.close()
    throw new Error(`${error.message}\n${log.join('\n').slice(-6000)}`, { cause: error })
  }
}
