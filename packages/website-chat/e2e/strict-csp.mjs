// The widget on a website whose Content-Security-Policy allows only what the
// install step tells a developer to allow — the API origin in script-src and
// connect-src — and `style-src 'self'` with no 'unsafe-inline'. Serves the
// built dist/chat.js (run `vite build` first; `pnpm check:csp` does) and a
// config route from one origin, opens the page in headless Chromium, and fails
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
const CSP = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'"
const KEY = 'wc_strict_csp_check_0000000'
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
const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Strict CSP</title></head>
<body><h1>A website with a strict Content-Security-Policy</h1>
<script src="/api/widget/v1/chat.js" data-key="${KEY}" async></script></body></html>`

const chatJs = await readFile(resolve(PACKAGE_ROOT, 'dist', 'chat.js'), 'utf8').catch(() => {
  throw new Error('dist/chat.js is missing: run `pnpm check:csp`, which builds it first')
})

const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://127.0.0.1')
  const send = (type, body, headers = {}) => {
    response.writeHead(200, { 'content-type': type, ...headers })
    response.end(body)
  }
  if (pathname === '/') return send('text/html', PAGE, { 'content-security-policy': CSP })
  if (pathname === '/api/widget/v1/chat.js') return send('text/javascript', chatJs)
  if (pathname === `/api/widget/v1/${KEY}/config`) return send('application/json', JSON.stringify(CONFIG))
  response.writeHead(404)
  return response.end()
})
await new Promise((done) => { server.listen(0, '127.0.0.1', done) })
const address = server.address()
const origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`

const executablePath = process.env.CHROMIUM_PATH?.trim() || undefined
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : {}), headless: true })
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } })
    const writes = []
    page.on('request', (request) => { if (request.method() === 'POST') writes.push(request.url()) })
    await page.addInitScript(() => {
      window.cspViolations = []
      document.addEventListener('securitypolicyviolation', (event) => {
        window.cspViolations.push({ directive: event.violatedDirective, blocked: event.blockedURI,
          source: event.sourceFile, line: event.lineNumber, column: event.columnNumber })
      })
    })
    await page.goto(origin)
    // Keep readiness polling in the browser driver's DOM locator machinery.
    await page.locator('nessie-chat .bubble').waitFor({ state: 'visible' })
    await page.locator('nessie-chat').getByRole('button', { name: 'Chat with us', exact: true }).click()
    await page.locator('nessie-chat .panel').waitFor({ state: 'visible' })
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
    const message = page.getByRole('textbox', { name: 'Write a message…', exact: true })
    const newLine = page.getByRole('button', { name: 'New line', exact: true })
    await message.fill('First lineSecond line')
    await message.evaluate((element) => element.setSelectionRange(10, 10))
    await newLine.click()
    assert.equal(await message.inputValue(), 'First line\nSecond line')
    await message.press('x')
    assert.equal(await message.inputValue(), 'First line\nxSecond line', 'typing resumes after the inserted line break')
    await message.fill('x'.repeat(2000))
    assert.equal(await newLine.isDisabled(), true, 'the button respects the character limit')
    await message.evaluate((element) => element.setSelectionRange(0, 2))
    await newLine.click()
    assert.equal((await message.inputValue()).length, 1999, 'a line break can replace selected text at the limit')
    assert.equal((await message.inputValue()).startsWith('\n'), true)
    assert.deepEqual(writes, [], 'inserting line breaks never starts or sends a conversation')
    assert.deepEqual(await page.evaluate(() => window.cspViolations), [])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    console.log(`The ${width}px widget drew under "${CSP}"; New line preserved the draft, caret and limit.`)
    await page.close()
  }
} finally {
  await browser.close()
  server.close()
}
