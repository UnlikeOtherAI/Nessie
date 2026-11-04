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
const shots = resolve(process.env.CRM_WATCH_SHOTS_DIR ?? '../tmp/crm-record-watch/screenshots')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
let active
try {
  await warmAdmin(browser, '/comms/customers')
  for (const width of [1280, 390]) {
    const fixture = createWatchFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    active = page
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const take = async name => {
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(shots, `${before ? 'before' : 'after'}-${width}-${name}.png`), fullPage: true })
      evidence.push({ width, name, url: page.url() })
      console.log(`${width}: ${name}`)
    }
    const person = `${adminUrl}/comms/customers/deepcrm/${fixture.ids.team}/record-1`
    await page.goto(person)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await take('person')
    const business = `${adminUrl}/comms/records/deepcrm/${fixture.ids.team}/obj-company/record-1`
    await page.goto(business)
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await take('business')
    if (before) { await context.close(); continue }
    const open = () => page.getByRole('button', { name: /^(Watch changes|Watching changes|Watch needs attention)$/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Watch changes', exact: true })
    await open()
    await page.getByLabel('Which changes?', { exact: true }).waitFor()
    await take('first-watch')
    await page.getByRole('button', { name: 'Start watching', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().enabled, true)
    await page.reload()
    await page.getByRole('button', { name: 'Watching changes', exact: true }).waitFor()
    await take('watching')
    await open()
    await page.getByLabel('Which changes?', { exact: true }).selectOption('custom')
    await page.getByLabel('What are you looking for?', { exact: true }).fill('Dej vědět, až změní majitele — i překlep v zadání zvládni.')
    await page.getByLabel('When a change matches', { exact: true }).selectOption('agent')
    await page.getByPlaceholder('Choose an agent').fill('Account')
    await page.getByRole('button', { name: /Account watcher/ }).click()
    await take('custom-agent')
    fixture.setFailure('UNAVAILABLE')
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.match(await page.getByLabel('What are you looking for?', { exact: true }).inputValue(), /Dej vědět/)
    await take('save-retry')
    fixture.setFailure(null)
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().target, 'agent')
    assert.equal(fixture.current().agentId, fixture.agentId)
    await open()
    fixture.changeElsewhere()
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await page.getByRole('button', { name: 'Reload settings', exact: true }).waitFor()
    await take('changed-elsewhere')
    await page.getByRole('button', { name: 'Reload settings', exact: true }).click()
    await page.waitForFunction(() => document.querySelector('select')?.value === 'structure')
    await page.getByRole('button', { name: 'Pause watch', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().enabled, false)
    await open()
    await take('paused')
    await page.getByRole('button', { name: 'Resume watching', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    fixture.setHealth('needs_sign_in')
    await page.reload()
    await page.getByRole('button', { name: 'Watch needs attention', exact: true }).waitFor()
    await open()
    await take('needs-attention')
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    fixture.setReadFailure(true)
    await page.reload()
    await open()
    await page.getByText('Couldn’t load the watch settings. Retry', { exact: true }).waitFor()
    await take('load-retry')
    fixture.setReadFailure(false)
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByLabel('Which changes?', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Pause watch', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().enabled, false)
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({ revision: process.env.CRM_WATCH_SOURCE_REVISION,
    before, evidence }, null, 2))
} catch (error) {
  if (active && !active.isClosed()) {
    await active.screenshot({ path: resolve(shots, 'failure.png'), fullPage: true })
    console.error((await active.locator('body').innerText()).slice(-9000))
  }
  throw error
} finally { await browser.close(); await admin.stop() }
