#!/usr/bin/env node
// The bubble on the Nessie landing page, pictured in every state at 1280 and
// 390 px over the demo conversation (`?chat=demo&chatState=<state>`). Starts
// the landing's own Vite server on a port of its own, keeps the browser off
// the network, and asserts each page rendered without an error.
// Screenshots go to WEBSITE_CHAT_SHOTS_DIR as landing-<width>-<state>.png.
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'

const here = dirname(fileURLToPath(import.meta.url))
const WEB_ROOT = resolve(here, '..')
const REPO_ROOT = resolve(WEB_ROOT, '..')
const PORT = Number(process.env.WEB_E2E_PORT || 5476)
const URL_BASE = `http://127.0.0.1:${PORT}`
const shots = process.env.WEBSITE_CHAT_SHOTS_DIR || join(REPO_ROOT, 'e2e', 'screenshots', 'website-chat-landing')
const STATES = ['closed', 'form', 'chat', 'handover', 'resolved', 'offline']
// While Support answers, the panel says it is an AI assistant and that a person can take over; a person on the
// conversation, or a panel taking a message for later, says neither.
const DISCLOSED = new Set(['form', 'chat', 'resolved'])
const DISCLOSURE = "You're chatting with an AI assistant. A person from the team can take over."
const WIDTHS = [1280, 390]

const waitForUrl = async (url, timeoutMs = 120_000) => {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (response.status < 500) {
        await response.arrayBuffer()
        return
      }
    } catch {
      // not up yet
    }
    await new Promise((done) => { setTimeout(done, 250) })
  }
  throw new Error(`${url} never answered`)
}

const startWeb = () => {
  const vite = resolve(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js')
  const child = spawn(process.execPath, [vite, '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: WEB_ROOT,
    detached: process.platform !== 'win32',
    env: { ...process.env, VITE_NESSIE_API_ORIGIN: 'http://127.0.0.1:9' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  })
  const log = []
  child.stdout.on('data', (chunk) => log.push(String(chunk)))
  child.stderr.on('data', (chunk) => log.push(String(chunk)))
  return {
    output: () => log.join(''),
    stop: () => {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true })
      else if (child.pid) process.kill(-child.pid, 'SIGTERM')
    },
  }
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const web = startWeb()
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  try {
    await waitForUrl(URL_BASE)
    for (const width of WIDTHS) {
      const context = await browser.newContext({
        deviceScaleFactor: 1, hasTouch: width < 800, locale: 'en-GB', viewport: { height: width < 800 ? 844 : 800, width },
      })
      // The landing asks the API for the signed-in person's teams; off the network, it has none.
      await context.route('**/api/**', (route) => route.fulfill({ status: 204 }))
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      for (const state of STATES) {
        await page.goto(`${URL_BASE}/?chat=demo&chatState=${state}`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => document.querySelector('[data-nessie-chat]') !== null, null, { timeout: 60_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(900)
        await page.screenshot({ path: join(shots, `landing-${width}-${state}.png`) })
        if (state === 'closed') continue
        const disclosure = await page.evaluate(() => {
          const line = document.querySelector('[data-nessie-chat]')?.shadowRoot?.querySelector('.disclosure')
          return line && !line.hidden && line.getBoundingClientRect().height > 0 ? line.textContent : null
        })
        const expected = DISCLOSED.has(state) ? DISCLOSURE : null
        if (disclosure !== expected) throw new Error(`${width}px ${state}: AI disclosure ${JSON.stringify(disclosure)}`)
      }
      if (width === 1280) {
        await page.goto(`${URL_BASE}/?chat=demo`, { timeout: 120_000, waitUntil: 'domcontentloaded' })
        await page.waitForFunction(() => document.querySelector('[data-nessie-chat]') !== null, null, { timeout: 60_000 })
        await page.waitForTimeout(900)
        await page.screenshot({ fullPage: true, path: join(shots, 'landing-1280-full-page.png') })
      }
      if (errors.length > 0) throw new Error(`${width}px page errors:\n${errors.join('\n')}`)
      await context.close()
      process.stdout.write(`  ${width}px passed\n`)
    }
    process.stdout.write(`Landing page website chat pictures taken: ${shots}\n`)
  } catch (error) {
    process.stderr.write(`${web.output().slice(-2_000)}\n`)
    throw error
  } finally {
    await browser.close()
    web.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
