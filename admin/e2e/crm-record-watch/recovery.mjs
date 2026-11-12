import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { createWatchFixture } from './fixtures.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
const before = process.env.CRM_WATCH_BEFORE === '1'
const capture = process.argv.includes('--capture')
const shots = resolve(process.env.CRM_WATCH_SHOTS_DIR ?? '../tmp/crm-watch-recovery/screenshots')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
try {
  await warmAdmin(browser, '/comms/customers')
  for (const [width, height] of [[1280, 900], [390, 900]]) {
    const fixture = createWatchFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, height)
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    await page.goto(`${adminUrl}/comms/records/deepcrm/${fixture.ids.team}/obj-company/company-1`)
    await page.getByRole('button', { name: 'Watch changes', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Watch changes', exact: true })
    await dialog.getByLabel('Which changes?', { exact: true }).selectOption('custom')
    const criteria = 'Tell me when the business changes its name.'
    await dialog.getByLabel('What are you looking for?').fill(criteria)
    await dialog.getByRole('button', { name: 'Start watching', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    const configuration = { ...fixture.current() }
    const writes = fixture.writes.length
    fixture.setHealth('unavailable')
    await page.reload()
    await page.getByRole('button', { name: 'Watch retrying', exact: true }).click()
    await dialog.getByText(before ? 'DeepCRM is unavailable. This watch will retry automatically.'
      : 'Changes could not be checked. This watch will retry automatically.', { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Save watch', exact: true }).isEnabled(), true)
    assert.equal(await dialog.getByRole('button', { name: 'Pause watch', exact: true }).isEnabled(), true)
    await settled(page)
    const file = `${before ? 'before' : 'after'}-${width}-retrying.png`
    if (capture) await page.screenshot({ path: resolve(shots, file), fullPage: true })
    evidence.push({ width, height, state: 'temporary-check-failure', file: capture ? file : null, url: page.url() })
    console.log(`${width}: retrying watch remains editable and pausable`)
    if (!before) {
      fixture.setHealth('ok')
      // Let the actual query's interval recover the held-open dialog. No Save,
      // Reload or replacement watch may turn a temporary failure into a gap.
      await dialog.getByText('Watching new saved changes.', { exact: true }).waitFor({ timeout: 45_000 })
      assert.equal(await dialog.getByLabel('What are you looking for?').inputValue(), criteria)
      assert.equal(fixture.current().revision, configuration.revision)
      assert.equal(fixture.writes.length, writes)
      assert.equal(fixture.current().enabled, true)
      console.log(`${width}: open dialog recovered automatically without rewriting the watch`)
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({
    revision: process.env.CRM_WATCH_SOURCE_REVISION, before, capture, evidence,
  }, null, 2))
} finally { await browser.close(); await admin.stop() }
