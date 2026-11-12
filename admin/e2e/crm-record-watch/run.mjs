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
const shots = resolve(process.env.CRM_WATCH_SHOTS_DIR ?? '../tmp/crm-record-watch/screenshots')
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
const evidence = []
let active
try {
  await warmAdmin(browser, '/comms/customers')
  for (const [width, height] of [[1280, 900], [390, 900], ...before ? [] : [[390, 660]]]) {
    const fixture = createWatchFixture()
    fixture.setAgentsAvailable(false)
    const { page, context } = await createCommsPage(browser, fixture, width, height)
    active = page
    page.setDefaultTimeout(60_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const short = height === 660
    const take = async name => {
      if (short && !['custom-agent', 'changed-elsewhere', 'save-retry'].includes(name)) return
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      if (short && (name === 'changed-elsewhere' || name === 'save-retry')) {
        const action = page.getByRole('button', { name: name === 'changed-elsewhere' ? 'Reload latest settings' : 'Save watch', exact: true })
        assert.equal(await action.evaluate(element => {
          const rect = element.getBoundingClientRect()
          return rect.top >= 0 && rect.bottom <= innerHeight
        }), true, 'recovery action is visible on a short phone without another scroll')
      }
      if (capture) await page.screenshot({ path: resolve(shots,
        `${before ? 'before' : 'after'}-${width}${short ? '-short' : ''}-${name}.png`), fullPage: true })
      evidence.push({ width, height, name, url: page.url() })
      console.log(`${width}: ${name}`)
    }
    const person = `${adminUrl}/comms/customers/deepcrm/${fixture.ids.team}/record-1`
    await page.goto(person)
    await page.getByRole('heading', { name: 'Casey Morgan', exact: true }).waitFor()
    await take('person')
    const business = `${adminUrl}/comms/records/deepcrm/${fixture.ids.team}/obj-company/company-1`
    await page.goto(business)
    await page.getByRole('heading', { name: 'Harbour Workshop', exact: true }).waitFor()
    await take('business')
    if (before) {
      fixture.setRecordOutage(true)
      for (const [url, name] of [[person, 'person-unavailable'], [business, 'business-unavailable']]) {
        await page.goto(url)
        await page.getByRole('button', { name: 'Retry', exact: true }).first().waitFor()
        await take(name)
      }
      await context.close(); continue
    }
    const open = () => page.getByRole('button', { name: /^(Watch changes|Watching changes|Watch needs attention|Watch paused|Watch stopped|Watch retrying)$/ }).click()
    const dialog = page.getByRole('dialog', { name: 'Watch changes', exact: true })
    await open()
    await page.getByLabel('Which changes?', { exact: true }).waitFor()
    await take('first-watch')
    await page.getByLabel('Which changes?', { exact: true }).selectOption('significant')
    await take('significant')
    await page.getByLabel('Which changes?', { exact: true }).selectOption('custom')
    assert.equal(await page.getByRole('button', { name: 'Start watching', exact: true }).isEnabled(), false)
    await take('custom-empty')
    await page.getByLabel('Which changes?', { exact: true }).selectOption('any')
    await page.getByLabel('Who should be told?', { exact: true }).selectOption('agent')
    await page.getByText('No agents are available here. Choose Message me.', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Start watching', exact: true }).isEnabled(), false)
    await take('no-agents')
    await page.getByLabel('Who should be told?', { exact: true }).selectOption('me')
    await page.getByRole('button', { name: 'Start watching', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().enabled, true)
    fixture.setAgentsAvailable(true)
    await page.reload()
    await page.getByRole('button', { name: 'Watching changes', exact: true }).waitFor()
    await take('watching')
    await open()
    await page.getByLabel('Which changes?', { exact: true }).selectOption('custom')
    await page.getByLabel('What are you looking for?').fill('Dej vědět, až změní majitele — i překlep v zadání zvládni.')
    await page.getByLabel('Who should be told?', { exact: true }).selectOption('agent')
    await page.getByPlaceholder('Choose an agent').waitFor()
    await take('choose-agent')
    await page.getByPlaceholder('Choose an agent').fill('Account')
    await page.getByRole('button', { name: /Account watcher/ }).click()
    await take('custom-agent')
    fixture.setFailure('UNAVAILABLE')
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await page.getByRole('alert').waitFor()
    assert.match(await page.getByLabel('What are you looking for?').inputValue(), /Dej vědět/)
    await take('save-retry')
    fixture.setFailure(null)
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().target, 'agent')
    assert.equal(fixture.current().agentId, fixture.agentId)
    await open()
    fixture.changeElsewhere()
    await page.getByRole('button', { name: 'Save watch', exact: true }).click()
    await page.getByRole('button', { name: 'Reload latest settings', exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Save watch', exact: true }).isEnabled(), false)
    assert.equal(await page.getByRole('button', { name: 'Pause watch', exact: true }).isEnabled(), false)
    await take('changed-elsewhere')
    await page.getByRole('button', { name: 'Reload latest settings', exact: true }).click()
    await dialog.getByLabel('Which changes?', { exact: true })
      .locator('option[value="structure"]:checked').waitFor({ state: 'attached' })
    for (const kind of ['schema', 'authority']) {
      fixture.driftMetadata(kind)
      await page.getByRole('button', { name: 'Save watch', exact: true }).click()
      await page.getByRole('button', { name: 'Reload latest settings', exact: true }).click()
      const save = page.getByRole('button', { name: 'Save watch', exact: true })
      await page.waitForFunction(() => [...document.querySelectorAll('button')]
        .some(button => button.textContent === 'Save watch' && !button.disabled))
      await save.click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(fixture.writes.at(-1)[`${kind}Version`], `native-${kind}-2`)
      console.log(`${width}: ${kind} conflict recovered with fresh metadata`)
      await open()
    }
    await page.getByRole('button', { name: 'Pause watch', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(fixture.current().enabled, false)
    await take('paused-header')
    await open()
    await take('paused')
    await page.getByRole('button', { name: 'Resume watching', exact: true }).click()
    await dialog.waitFor({ state: 'hidden' })
    fixture.setHealth('needs_sign_in')
    await page.reload()
    await page.getByRole('button', { name: 'Watch needs attention', exact: true }).waitFor()
    await take('stopped-header')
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
    for (const [url, recordId, objectId, name] of [[person, 'record-1', 'obj-person', 'person'],
      [business, 'company-1', 'obj-company', 'business']]) {
      fixture.seedWatch(recordId, objectId)
      fixture.setRecordOutage(true)
      await page.goto(url)
      await page.getByRole('button', { name: 'Watching changes', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Retry', exact: true }).first().waitFor()
      await take(`${name}-unavailable`)
      await open()
      await page.getByText('This record couldn’t be loaded. You can pause this watch, but you’ll need to load the record before changing or resuming it.',
        { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Save watch', exact: true }).isEnabled(), false)
      assert.equal(await dialog.getByRole('button', { name: 'Remove Account watcher', exact: true }).count(), 0)
      await take(`${name}-outage-watch`)
      await page.getByRole('button', { name: 'Pause watch', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(fixture.current(recordId).enabled, false)
      assert.equal(fixture.writes.at(-1).schemaVersion, undefined)
      await page.reload()
      await page.getByRole('button', { name: 'Watch paused', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Retry', exact: true }).first().waitFor()
      if (name === 'business') await take('business-outage-paused-header')
      await open()
      await page.getByText('This record couldn’t be loaded. Retry to load it before changing or resuming this watch.',
        { exact: true }).waitFor()
      if (name === 'business') await take('business-outage-paused')
      assert.equal(await page.getByRole('button', { name: 'Resume watching', exact: true }).isEnabled(), false)
      fixture.setRecordOutage(false)
      const recovery = await Promise.allSettled([
        dialog.getByRole('button', { name: 'Retry', exact: true }).click({ timeout: 5000 }),
        page.waitForFunction(() => [...document.querySelectorAll('button')]
          .some(button => button.textContent === 'Resume watching' && !button.disabled)),
      ])
      if (recovery[1].status === 'rejected') throw recovery[1].reason
      if (recovery[0].status === 'rejected' && recovery[0].reason.name !== 'TimeoutError') throw recovery[0].reason
      await page.getByRole('button', { name: 'Resume watching', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(fixture.current(recordId).enabled, true)
      console.log(`${width}: cold ${name} outage pause, reload and recovery passed`)
    }
    fixture.holdRecords()
    try {
      await page.goto(business)
      await page.getByRole('button', { name: 'Watching changes', exact: true }).waitFor()
      await open()
      await page.getByText('Loading the record…', { exact: true }).waitFor()
      assert.equal(await dialog.getByRole('button', { name: 'Retry', exact: true }).count(), 0)
      assert.equal(await dialog.getByRole('button', { name: 'Save watch', exact: true }).isEnabled(), false)
      await take('business-watch-loading')
      await dialog.getByRole('button', { name: 'Pause watch', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(fixture.current().enabled, false)
      console.log(`${width}: pause works before native reads respond`)
    } finally { fixture.releaseRecords() }
    fixture.removeWatch('company-1')
    fixture.setRecordOutage(true)
    await page.goto(business)
    await page.getByRole('button', { name: 'Watch changes', exact: true }).waitFor()
    await page.getByRole('button', { name: 'Retry', exact: true }).first().waitFor()
    await take('business-outage-new-header')
    await open()
    await page.getByText('This record couldn’t be loaded. Retry to load it before starting a watch.',
      { exact: true }).waitFor()
    assert.equal(await dialog.getByRole('button', { name: 'Start watching', exact: true }).isEnabled(), false)
    assert.equal(await dialog.getByRole('button', { name: 'Pause watch', exact: true }).count(), 0)
    await take('business-outage-new')
    assert.deepEqual(errors, [])
    await context.close()
  }
  await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({ revision: process.env.CRM_WATCH_SOURCE_REVISION,
    before, capture, evidence }, null, 2))
} catch (error) {
  if (active && !active.isClosed()) {
    if (capture) await active.screenshot({ path: resolve(shots, 'failure.png'), fullPage: true })
    console.error((await active.locator('body').innerText()).slice(-9000))
  }
  throw error
} finally { await browser.close(); await admin.stop() }
