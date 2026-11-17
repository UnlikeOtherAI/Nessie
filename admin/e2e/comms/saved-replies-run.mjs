#!/usr/bin/env node
// Isolated saved-reply WebMCP coverage against the real admin and test fixture.
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'
import { walkSavedReplyWebmcp, walkSavedRepliesPhone } from './saved-replies.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR
  || join(homedir(), '.nessie', 'testing', 'comms-saved-replies', 'screenshots')
const shot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`), fullPage: true })

const run = async () => {
  await mkdir(shots, { recursive: true })
  const admin = await startAdmin()
  const browser = withShellBoot(await chromium.launch(
    { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
  const contexts = []
  try {
    await warmAdmin(browser, '/comms')
    const fixture = createCommsFixtures()
    const desktop = await createCommsPage(browser, fixture, 1440, 900)
    contexts.push(desktop.context)
    const desktopErrors = []
    const desktopConsoleErrors = []
    desktop.page.on('console', (message) => {
      if (message.type() === 'error') desktopConsoleErrors.push(message.text())
    })
    desktop.page.on('pageerror', (error) => desktopErrors.push(String(error)))
    desktop.page.on('requestfailed', (request) => desktopErrors.push(
      `${request.url()}: ${request.failure()?.errorText}`))
    desktop.page.on('response', (response) => {
      if (response.status() >= 400) desktopErrors.push(`${response.status()} ${response.url()}`)
    })
    await desktop.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    await desktop.page.waitForURL((url) => url.pathname === '/comms/dashboard')
    await desktop.page.goto(`${adminUrl}/comms/saved-replies`, { waitUntil: 'domcontentloaded' })
    await desktop.page.getByRole('heading', { name: 'Saved replies' }).waitFor()
    await walkSavedReplyWebmcp({ adminUrl, errors: desktopErrors, fixture, page: desktop.page,
      shot, consoleErrors: desktopConsoleErrors })

    const phoneFixture = createCommsFixtures()
    const phone = await createCommsPage(browser, phoneFixture, 320, 700)
    contexts.push(phone.context)
    await phone.page.goto(`${adminUrl}/comms`, { waitUntil: 'domcontentloaded' })
    await phone.page.getByRole('navigation', { name: 'Clients' }).waitFor()
    await walkSavedRepliesPhone({ adminUrl, errors: [], page: phone.page, shot, consoleErrors: [] })
    process.stdout.write(`Saved replies browser workflow passed. Screenshots: ${shots}\n`)
  } finally {
    await Promise.all(contexts.map((context) => context.close()))
    await browser.close()
    await admin.stop()
  }
}

run().catch((error) => { process.stderr.write(`${error.stack || error}\n`); process.exitCode = 1 })
