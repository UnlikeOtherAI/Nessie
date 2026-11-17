#!/usr/bin/env node
// A tab left open across a deploy asks for a lazy screen's file that the new
// build no longer serves. Safari reported it as "Importing a module script
// failed" on React Router's developer error page. This drives the production
// bundle (Vite's preload helper exists only there) with the Inbox chunk
// answered the way a deploy answers it: a 404 HTML page.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

process.env.NAV_E2E_ADMIN_MODE = 'preview'
const { ADMIN_URL, chromiumPath } = await import('../navigation/lib/config.mjs')
const { startAdmin, stopProcess } = await import('../navigation/lib/servers.mjs')
const { createCommsFixtures } = await import('../comms/fixtures.mjs')

const shots = process.env.STALE_BUILD_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'stale-build', 'screenshots')
const assert = (value, message) => { if (!value) throw new Error(message) }
const INBOX_CHUNK = /\/assets\/CommsPage-[^/]+\.js$/

/** `missing` decides, per request for the Inbox chunk, whether the deploy has removed it. */
const openInbox = async (browser, missing) => {
  const fixture = createCommsFixtures()
  const context = await browser.newContext({ viewport: { width: 1280, height: 860 } })
  await context.addInitScript(() => {
    localStorage.setItem('nessie.admin.token', 'connected-mail-e2e-token')
    class QuietWebSocket extends EventTarget {
      static OPEN = 1
      readyState = 1
      close() {}
      send() {}
    }
    window.WebSocket = QuietWebSocket
  })
  await context.route('**/api/**', (route, request) => fixture.respond(route, request))
  let chunkRequests = 0
  await context.route(INBOX_CHUNK, (route) => {
    chunkRequests += 1
    return missing(chunkRequests)
      ? route.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>404 Not Found</body></html>' })
      : route.continue()
  })
  const page = await context.newPage()
  page.setDefaultTimeout(20_000)
  let documentLoads = 0
  // Full document loads only; the app's own history updates are not reloads.
  page.on('domcontentloaded', () => { documentLoads += 1 })
  await page.goto(`${ADMIN_URL}/comms/inbox`, { waitUntil: 'domcontentloaded' })
  return { context, page, chunkRequests: () => chunkRequests, documentLoads: () => documentLoads }
}

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin({ reuseExisting: false })
  const browser = withShellBoot(await chromium.launch({ headless: true, executablePath: chromiumPath() }))
  try {
    // The deploy removed the old chunk; the reload lands on the current build.
    const recovered = await openInbox(browser, (request) => request === 1)
    await recovered.page.getByText('Casey Morgan').first().waitFor()
    assert(recovered.chunkRequests() === 2, `Inbox chunk requested ${recovered.chunkRequests()} times`)
    assert(recovered.documentLoads() === 2, `Expected one reload, saw ${recovered.documentLoads() - 1}`)
    assert(await recovered.page.getByText('Hey developer').count() === 0, 'React Router developer page shown')
    await recovered.page.screenshot({ path: join(shots, 'stale-chunk-recovered.png') })
    await recovered.context.close()

    // The current build itself lacks the file: one reload, then the error
    // screen with Reload instead of a reload loop or the developer page.
    const broken = await openInbox(browser, () => true)
    await broken.page.getByRole('heading', { name: 'Nessie has been updated' }).waitFor()
    await broken.page.getByRole('button', { name: 'Reload' }).waitFor()
    await broken.page.waitForTimeout(1_500)
    assert(broken.documentLoads() === 2, `Expected exactly one automatic reload, saw ${broken.documentLoads() - 1}`)
    assert(await broken.page.getByText('Hey developer').count() === 0, 'React Router developer page shown')
    await broken.page.screenshot({ path: join(shots, 'stale-chunk-error-screen.png') })
    await broken.context.close()
    process.stdout.write(`Stale build recovery passed. Screenshots: ${shots}\n`)
  } finally {
    await browser.close()
    await stopProcess(admin)
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
