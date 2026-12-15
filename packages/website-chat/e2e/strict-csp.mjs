// The widget on a website whose Content-Security-Policy allows only what the
// install step tells a developer to allow — the API origin in script-src and
// connect-src — and `style-src 'self'` with no 'unsafe-inline'. Serves the
// built dist/chat.js (run `vite build` first; `pnpm check:csp` does) and a
// config route from a separate origin, opens the page in headless Chromium, and fails
// on any CSP violation or a bubble that is not drawn by the widget's own
// stylesheet. A `<style>` element in the shadow root is refused under this
// policy, and the widget then falls apart over the page; the constructed sheet
// it adopts is not (docs/plans/2026-10-16-website-chat/api.md → "Threats").
// Chromium is playwright-core's own download, or CHROMIUM_PATH. Local only:
// never part of CI.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const KEY = 'wc_strict_csp_check_0000000'
let devices = ['mobile', 'tablet', 'desktop']
const CONFIG = {
  key: KEY,
  appearance: {
    position: 'bottom-right', offset: 24, shape: 'circle', size: 'medium',
    icon: { kind: 'mark', name: 'chat' }, accent: '#0266fa', theme: 'light',
    label: 'Chat with us', title: 'Chat with Acme', welcome: 'Hi! Ask us anything.', poweredBy: true, language: 'en-GB',
  },
  intake: { name: 'optional', email: 'optional', consent: { required: false, text: 'I agree.', url: null } },
  responder: { displayName: 'Acme', agent: { name: 'Support', avatarUrl: null } },
  availability: 'live',
}

const chatJs = await readFile(resolve(PACKAGE_ROOT, 'dist', 'chat.js'), 'utf8').catch(() => {
  throw new Error('dist/chat.js is missing: run `pnpm check:csp`, which builds it first')
})

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1')
  const send = (type, body, headers = {}) => {
    response.writeHead(200, { 'content-type': type, ...headers })
    response.end(body)
  }
  if (pathname === '/api/widget/v1/chat.js') return send('text/javascript', chatJs, {
    'cross-origin-resource-policy': 'cross-origin',
  })
  if (pathname === `/api/widget/v1/${KEY}/config`) return send('application/json', JSON.stringify({
    ...CONFIG, appearance: { ...CONFIG.appearance, devices },
  }), { 'access-control-allow-origin': request.headers.origin, vary: 'Origin' })
  response.writeHead(404)
  return response.end()
})
await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
const address = server.address()
const apiOrigin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`
const CSP = `default-src 'none'; script-src ${apiOrigin}; connect-src ${apiOrigin}; style-src 'self'`
const website = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP })
  response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Strict CSP</title></head>
    <body><h1>A customer website on a different origin</h1>
    <script src="${apiOrigin}/api/widget/v1/chat.js" data-key="${KEY}" async></script></body></html>`)
})
await new Promise((done) => { website.listen(0, '127.0.0.1', done) })
const websiteAddress = website.address()
const origin = `http://127.0.0.1:${websiteAddress.port}`

const executablePath = process.env.CHROMIUM_PATH?.trim() || undefined
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  await page.addInitScript(() => {
    window.cspViolations = []
    document.addEventListener('securitypolicyviolation', (event) => {
      window.cspViolations.push(`${event.violatedDirective} ${event.blockedURI}`)
    })
  })
  await page.goto(origin)
  await page.waitForFunction(() => document.querySelector('nessie-chat')?.shadowRoot?.querySelector('.bubble'))
  await page.evaluate(() => document.querySelector('nessie-chat').shadowRoot.querySelector('.bubble').click())
  await page.waitForFunction(() => getComputedStyle(
    document.querySelector('nessie-chat').shadowRoot.querySelector('.panel'),
  ).visibility === 'visible')
  const drawn = await page.evaluate(() => {
    const root = document.querySelector('nessie-chat').shadowRoot
    const bubble = getComputedStyle(root.querySelector('.bubble'))
    return {
      violations: window.cspViolations,
      styleElements: root.querySelectorAll('style').length,
      bubble: { position: bubble.position, radius: bubble.borderRadius, background: bubble.backgroundColor },
      head: getComputedStyle(root.querySelector('.head')).backgroundColor,
    }
  })
  assert.deepEqual(drawn.violations, [], 'the page reported no Content-Security-Policy violation')
  assert.equal(drawn.styleElements, 0, 'the stylesheet is adopted, not a <style> element')
  assert.deepEqual(drawn.bubble, { position: 'absolute', radius: '50%', background: 'rgb(2, 102, 250)' })
  assert.equal(drawn.head, 'rgb(2, 102, 250)', 'the open panel is styled')
  for (let mask = 0; mask < 8; mask += 1) {
    devices = ['mobile', 'tablet', 'desktop'].filter((_device, index) => mask & (1 << index))
    for (const [device, width] of [['mobile', 390], ['tablet', 768], ['desktop', 1280]]) {
      await page.setViewportSize({ width, height: 800 })
      await page.reload()
      await page.locator('nessie-chat').waitFor({ state: 'attached' })
      assert.equal(await page.locator('nessie-chat').isVisible(), devices.includes(device),
        `${JSON.stringify(devices)} at ${device} width`)
      assert.deepEqual(await page.evaluate(() => window.cspViolations), [])
    }
  }
  devices = ['desktop']
  await page.reload()
  const chat = page.locator('nessie-chat')
  await chat.waitFor()
  await chat.getByRole('button', { name: 'Chat with us', exact: true }).click()
  await chat.locator('textarea').fill('Keep this draft when I rotate the page.')
  await page.setViewportSize({ width: 390, height: 800 })
  await chat.waitFor({ state: 'hidden' })
  await page.evaluate(() => window.NessieChat.open())
  assert.equal(await chat.locator('.bubble').getAttribute('aria-expanded'), 'false', 'hidden chat cannot reopen')
  await page.setViewportSize({ width: 1280, height: 800 })
  await chat.waitFor({ state: 'visible' })
  await chat.getByRole('button', { name: 'Chat with us', exact: true }).click()
  assert.equal(await chat.locator('textarea').inputValue(), 'Keep this draft when I rotate the page.')
  await page.evaluate(() => window.NessieChat.destroy())
  await page.setViewportSize({ width: 768, height: 800 })
  assert.equal(await chat.count(), 0, 'destroying removes the host and its resize listener')
  console.log(`The widget drew under "${CSP}" with no violation.`)
  console.log('Cross-origin loading, all device selections, resize, draft retention and teardown passed.')
} finally {
  await browser.close()
  server.close()
  website.close()
}
