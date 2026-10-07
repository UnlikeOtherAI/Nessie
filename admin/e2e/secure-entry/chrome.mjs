// A Chrome the secure-entry proof owns: headless, remote debugging on a
// loopback port Chrome picks, its own profile, and the self-signed fixture
// certificate accepted. Its browser WebSocket is what
// NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT names, so the cloud-browser stack
// drives it in place of Browserbase (`localCdpProviderFromEnv`).
//
// `readPage` is the test's own look at a page — the field the model never
// reads — over a CDP connection of its own, never through the product.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms) })

export const chromePath = () => process.env.CHROMIUM_PATH?.trim() || ''

const stopTree = async (child) => {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    await new Promise((done) => {
      const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      killer.once('error', done)
      killer.once('exit', done)
    })
    return
  }
  child.kill('SIGKILL')
}

export const startChrome = async () => {
  const executable = chromePath()
  if (!executable || !existsSync(executable)) {
    throw new Error('Set CHROMIUM_PATH to a Chrome or Chromium binary for the secure-entry proof.')
  }
  const profile = mkdtempSync(join(tmpdir(), 'nessie-secure-entry-chrome-'))
  const child = spawn(executable, [
    '--headless=new',
    '--remote-debugging-port=0',
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${profile}`,
    '--ignore-certificate-errors',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--lang=en-GB',
    'about:blank',
  ], { stdio: 'ignore', windowsHide: true })
  const portFile = join(profile, 'DevToolsActivePort')
  const deadline = Date.now() + 30_000
  while (!existsSync(portFile) || readFileSync(portFile, 'utf8').split('\n').length < 2) {
    if (Date.now() > deadline || child.exitCode !== null) {
      await stopTree(child)
      throw new Error('Chrome never opened its remote debugging port.')
    }
    await sleep(100)
  }
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n').map((line) => line.trim())
  return {
    endpoint: `ws://127.0.0.1:${port}${path}`,
    stop: async () => {
      const exited = child.exitCode === null ? new Promise((done) => { child.once('exit', done) }) : null
      await stopTree(child)
      await Promise.race([exited, sleep(10_000)])
      // Windows releases a killed Chrome's profile files a moment after it exits.
      try {
        rmSync(profile, { force: true, maxRetries: 20, recursive: true, retryDelay: 250 })
      } catch (error) {
        console.warn(`[secure-entry] left the Chrome profile at ${profile}: ${error instanceof Error ? error.message : error}`)
      }
    },
  }
}

/** One request on a fresh socket to the browser, or to a page through a flat session. */
const cdpSession = async (endpoint) => {
  const socket = new WebSocket(endpoint)
  await new Promise((ready, failed) => {
    socket.addEventListener('open', ready, { once: true })
    socket.addEventListener('error', () => failed(new Error('test CDP socket refused')), { once: true })
  })
  let nextId = 1
  const pending = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    const entry = pending.get(message.id)
    if (!entry) return
    pending.delete(message.id)
    if (message.error) entry.failed(new Error(message.error.message))
    else entry.ready(message.result)
  })
  const call = (method, params = {}, sessionId) => new Promise((ready, failed) => {
    const id = nextId
    nextId += 1
    pending.set(id, { failed, ready })
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
  })
  return { call, close: () => socket.close() }
}

/**
 * Evaluate an expression in the page whose address starts with `urlPrefix`:
 * how the test reads the field after the fill.
 */
export const readPage = async (endpoint, urlPrefix, expression) => {
  const cdp = await cdpSession(endpoint)
  try {
    const { targetInfos } = await cdp.call('Target.getTargets')
    const target = targetInfos.find((info) => info.type === 'page' && info.url.startsWith(urlPrefix))
    if (!target) throw new Error(`No page at ${urlPrefix}: ${targetInfos.map((info) => info.url).join(', ')}`)
    const { sessionId } = await cdp.call('Target.attachToTarget', { flatten: true, targetId: target.targetId })
    const { result } = await cdp.call('Runtime.evaluate', { expression, returnByValue: true }, sessionId)
    return result.value
  } finally {
    cdp.close()
  }
}
