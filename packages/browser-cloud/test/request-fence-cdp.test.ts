import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { localCdpProviderFromEnv } from '../src/local-cdp-provider.js'
import { installRequestFence, type RequestFenceClient } from '../src/request-fence.js'

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const chrome = process.env.CHROMIUM_PATH

test('real Chrome fences redirect, script request and popup; human control bypasses',
  { skip: !chrome, timeout: 60_000 }, async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'nessie-fence-proof-'))
    const key = join(folder, 'key.pem')
    const cert = join(folder, 'cert.pem')
    execFileSync(process.env.OPENSSL_PATH ?? 'openssl', [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost',
      '-keyout', key, '-out', cert,
    ], { stdio: 'ignore' })
    let fixtureCdp: RequestFenceClient | undefined
    const received: string[] = []
    const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (request, reply) => {
      received.push(request.url ?? '')
      if (request.url === '/redirect') {
        reply.writeHead(302, { location: 'https://login.xero.com/' }).end()
      } else reply.writeHead(200, { 'content-type': 'text/html' }).end('<title>Shop</title><h1>Order history</h1>')
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const origin = `https://127.0.0.1:${address.port}`
    const child = spawn(chrome!, ['--headless=new', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1',
      `--user-data-dir=${join(folder, 'profile')}`, '--ignore-certificate-errors', '--no-first-run',
      '--disable-popup-blocking', 'about:blank'], { stdio: 'ignore', windowsHide: true })
    t.after(async () => {
      await fixtureCdp?.call('Browser.close', {}, { sessionId: null }).catch(() => undefined)
      for (let retry = 0; retry < 30 && child.exitCode === null && child.signalCode === null; retry += 1) {
        await pause(100)
      }
      await new Promise<void>((resolve) => server.close(() => resolve()))
      if (process.platform === 'win32' && child.pid && (child.exitCode === null && child.signalCode === null)) {
        try {
          execFileSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' })
        } catch (error) {
          // The OS may exit before Node receives the child's exit event.
          await pause(500)
          if ((child.exitCode === null && child.signalCode === null)) throw error
        }
      } else if ((child.exitCode === null && child.signalCode === null)) child.kill('SIGKILL')
      await pause(500)
      rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    })
    const portFile = join(folder, 'profile', 'DevToolsActivePort')
    for (let retry = 0; retry < 100 && !existsSync(portFile); retry += 1) await pause(100)
    assert.ok(existsSync(portFile), 'Chrome opened CDP')
    const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n').map((part) => part.trim())
    const endpoint = `ws://127.0.0.1:${port}${path}`
    const provider = localCdpProviderFromEnv({
      mode: 'local', env: { NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT: endpoint },
    })
    assert.ok(provider?.connect)
    const cdp = await provider.connect(endpoint)
    fixtureCdp = cdp as RequestFenceClient
    t.after(() => cdp.close())
    await cdp.attachToPage()
    let human = false
    const denied: string[] = []
    await installRequestFence(cdp as RequestFenceClient, {
      humanControls: async () => human,
      denied: async (reason) => { denied.push(reason) },
    })
    await cdp.call('Page.navigate', { url: origin })
    await pause(300)
    await cdp.call('Runtime.evaluate', {
      expression: `fetch('${origin}/checkout').catch(() => 'blocked')`, awaitPromise: true,
    })
    assert.equal(received.includes('/checkout'), false)
    assert.ok(denied.includes('payment_page'))
    await cdp.call('Runtime.evaluate', { expression: `window.open('${origin}/checkout')` })
    await pause(500)
    assert.equal(received.includes('/checkout'), false, 'popup request never reaches checkout')
    await cdp.call('Runtime.evaluate', {
      expression: `const frame = document.createElement('iframe'); frame.src = '${origin}/checkout'; `
        + 'document.body.append(frame)',
    })
    await pause(300)
    assert.equal(received.includes('/checkout'), false, 'iframe request never reaches checkout')
    await cdp.call('Page.navigate', { url: `${origin}/redirect` })
    await pause(300)
    assert.ok(denied.includes('blocked_site'), 'redirect main-frame destination was intercepted')
    human = true
    await cdp.call('Page.navigate', { url: `${origin}/checkout` })
    await pause(300)
    assert.equal(received.includes('/checkout'), true, 'human control is unrestricted')
  })
