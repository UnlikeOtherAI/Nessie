#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import { createCommsFixtures } from './fixtures.mjs'
import { createCommsPage } from './page.mjs'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'

const shots = process.env.COMMS_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'unreplied-inbox')
await mkdir(shots, { recursive: true })
const server = await startAdmin()
const browser = withShellBoot(await chromium.launch(
  { headless: true, executablePath: process.env.CHROMIUM_PATH || undefined }))
try {
  await warmAdmin(browser, '/comms/inbox')
  for (const width of [1280, 390]) {
    const fixture = createCommsFixtures()
    const { context, page } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const rows = page.locator('.comms-queue-row')
    const toggle = page.getByRole('switch', { name: 'Unreplied', exact: true })
    const lastList = () => new URLSearchParams(fixture.calls.filter((call) =>
      call.pathname === '/api/comms/conversations').at(-1)?.search)
    await page.goto(`${adminUrl}/comms/inbox?view=all&state=all`, { waitUntil: 'domcontentloaded' })
    await rows.filter({ hasText: 'Jamie Chen' }).waitFor()
    assert.equal(await rows.count(), 3, 'off includes replied and unreplied')
    assert.equal(await toggle.getAttribute('aria-checked'), 'false')
    assert(!lastList().has('onlyUnreplied'), 'off does not request replied-only')
    await page.screenshot({ path: join(shots, `unreplied-off-${width}.png`) })
    await toggle.click()
    await page.waitForURL((url) => url.searchParams.get('unreplied') === 'true')
    await rows.filter({ hasText: 'Jamie Chen' }).waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.querySelectorAll('.comms-queue-row').length === 2)
    assert.equal(await rows.count(), 2, 'on excludes the entirely replied conversation')
    assert.equal(lastList().get('onlyUnreplied'), 'true')
    assert.equal(lastList().get('view'), 'all')
    assert(!lastList().has('state'), 'All states survives the toggle')
    await page.reload({ waitUntil: 'domcontentloaded' })
    await rows.first().waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'reload restores the positive filter')
    assert.equal(await rows.count(), 2)
    await page.screenshot({ path: join(shots, `unreplied-on-${width}.png`) })
    await rows.filter({ hasText: 'Casey Morgan' }).click()
    await page.getByRole('textbox', { name: 'Reply', exact: true }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('unreplied'), 'true')
    await page.goBack({ waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.pathname === '/comms/inbox' && url.searchParams.get('unreplied') === 'true')
    await rows.first().waitFor()
    assert.equal(await toggle.getAttribute('aria-checked'), 'true', 'Back retains the filter')
    await toggle.click()
    await rows.filter({ hasText: 'Jamie Chen' }).waitFor()
    assert.equal(await rows.count(), 3, 'off restores both kinds')
    assert(!new URL(page.url()).searchParams.has('unreplied'))
    assert.equal(new URL(page.url()).searchParams.get('state'), 'all')
    await page.goto(`${adminUrl}/comms/inbox?state=waiting_on_customer`, { waitUntil: 'domcontentloaded' })
    await rows.first().waitFor()
    await toggle.click()
    await page.waitForURL((url) => url.searchParams.get('unreplied') === 'true')
    await rows.filter({ hasText: 'Jamie Chen' }).waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.querySelectorAll('.comms-queue-row').length === 2)
    assert.equal(lastList().get('state'), 'waiting_on_customer', 'on preserves the status choice')
    await toggle.click()
    await rows.filter({ hasText: 'Jamie Chen' }).waitFor()
    assert.equal(lastList().get('state'), 'waiting_on_customer', 'off preserves the status choice')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false)
    assert.deepEqual(errors, [])
    console.log(`Unreplied switch ${width}: off includes both; on only unreplied; reload and status preserved`)
    await context.close()
  }
} finally {
  await browser.close()
  await server.stop()
}
