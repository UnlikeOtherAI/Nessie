import assert from 'node:assert/strict'
import { mkdir, writeFile, readFile } from 'node:fs/promises'
import { isAbsolute, resolve, relative, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { createClientsFinanceFixture } from './fixtures.mjs'
import { mainJourney, failureJourney, freshnessJourney, chooseSection } from './journeys.mjs'
import { inspectFinancePrivacy } from './privacy.mjs'

process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.CLIENTS_FINANCE_SHOTS_DIR
const evidencePath = target ? relative(repo, resolve(target)) : ''
const outside = evidencePath === '..' || evidencePath.startsWith('..' + sep) || isAbsolute(evidencePath)
if (!target || !isAbsolute(target) || !outside)
  throw new Error('Set CLIENTS_FINANCE_SHOTS_DIR to an absolute evidence directory outside the checkout')
const shots = resolve(target)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = []
let completed = false
await mkdir(shots, { recursive: true })
const admin = await startAdmin()
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
try {
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) {
    const fixture = createClientsFinanceFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const take = async name => {
      await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        width + ' ' + name + ': horizontal overflow')
      await page.screenshot({ path: resolve(shots, width + '-' + name + '.png'), fullPage: true })
      if (['live-client-context', 'business-finance-section', 'person-finance-section'].includes(name)) {
        const privacy = await inspectFinancePrivacy(page, '/@fs/' + repo.replaceAll('\\', '/')
          + '/packages/site-agent-browser/src/index.ts')
        if (privacy.screenshot) await writeFile(resolve(shots, width + '-assistant-' + name + '.jpg'),
          Buffer.from(privacy.screenshot.dataUrl.split(',')[1], 'base64'))
        evidence.push({ width, name: 'assistant-privacy-' + name, controls: privacy.controls,
          screenshot: privacy.disposition, url: page.url() })
      }
      evidence.push({ width, name, url: page.url() })
    }
    try {
      await mainJourney({ page, fixture, adminUrl, take, width })
      await failureJourney({ page, fixture, adminUrl, take })
      await freshnessJourney({ page, fixture, adminUrl, take })
      fixture.setLong(true)
      await page.goto(adminUrl + '/finance/live/clients')
      await page.getByRole('button').filter({ hasText: 'Live Harbour Studio' }).nth(1).waitFor()
      await take('long-names')
      fixture.setLong(false); fixture.setBusinessName('Harbour Studio')
      for (const [kind, name] of [['businesses', 'business'], ['customers', 'person']]) {
        await page.goto(adminUrl + '/comms/' + kind + '/deepcrm/' + fixture.binding.teamId + '/record-1')
        await page.getByRole('tab', { name: 'Finance', exact: true })
          .or(page.getByRole('button', { name: 'Record sections', exact: true })).waitFor()
        await chooseSection(page, 'Details')
        assert.equal(await page.locator('[data-client-finance-context]').count(), 0)
        await take('crm-' + name + '-details')
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(fixture.unhandled, [], 'Every read must have an explicit fixture contract')
    } finally { fixture.release(); await context.close() }
  }
  // Direct reciprocal bookmarks must not fetch Finance for nonpilot owners/admins/members.
  for (const role of ['member', 'owner', 'admin']) for (const alias of ['business', 'person', 'generic-person']) {
    const fixture = createClientsFinanceFixture(); fixture.setPilot(false); fixture.setRole(role)
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      const path = alias === 'business' ? '/comms/businesses/deepcrm/' + fixture.binding.teamId + '/record-1'
        : alias === 'person' ? '/comms/customers/deepcrm/' + fixture.binding.teamId + '/record-1'
          : '/comms/records/deepcrm/' + fixture.binding.teamId + '/obj-person/record-1'
      await page.goto(adminUrl + path + '?section=finance')
      await page.waitForURL(url => !url.searchParams.has('section'))
      await page.getByText('Finance is not available for this account.', { exact: true }).waitFor()
      assert.equal(fixture.calls.some(call => call.pathname.startsWith('/api/finance/')), false)
      assert.equal(await page.getByRole('tab', { name: 'Finance', exact: true }).count(), 0)
      if (role === 'owner') await page.screenshot({ path: resolve(shots, '390-nonpilot-' + alias + '.png'), fullPage: true })
      evidence.push({ width: 390, name: 'nonpilot-' + role + '-' + alias, url: page.url() })
    } finally { await context.close() }
  }
  // The same DOM input, value and cursor survive the actual 25-second capability renewal.
  {
    const fixture = createClientsFinanceFixture()
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    await page.clock.install()
    try {
      await page.goto(adminUrl + '/finance/live/clients')
      const search = page.getByRole('searchbox')
      await page.getByRole('button').filter({ hasText: 'two@example.invalid' }).waitFor()
      const filtered = page.waitForResponse(response => new URL(response.url()).searchParams.get('query') === 'Live Harbour')
      await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
      await search.fill('Live Harbour'); await filtered
      await page.getByRole('button').filter({ hasText: 'two@example.invalid' }).waitFor()
      const input = await search.elementHandle()
      await search.focus(); await search.evaluate(element => element.setSelectionRange(4, 4))
      await page.clock.fastForward(25001)
      await page.getByRole('button').filter({ hasText: 'two@example.invalid' }).waitFor()
      assert.equal(await search.evaluate((element, original) => element === original, input), true)
      assert.equal(await search.evaluate(element => document.activeElement === element), true)
      assert.equal(await search.inputValue(), 'Live Harbour')
      assert.equal(await search.evaluate(element => element.selectionStart), 4)
      evidence.push({ width: 390, name: 'picker-renewal-focus', url: page.url() })
    } finally { await context.close() }
  }
  // Renew through the production session coordinator while a protected read is held.
  for (const change of ['pilot', 'team', 'principal']) {
    const fixture = createClientsFinanceFixture()
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    await context.addInitScript(token => localStorage.setItem('nessie.admin.token', token), fixture.token())
    await page.clock.install()
    try {
      await page.goto(adminUrl + fixture.path())
      await page.getByText('Finance records could not be read. Try again.', { exact: true }).waitFor()
      fixture.hold()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await fixture.waitForHeld()
      fixture.setFailure('denied')
      if (change === 'pilot') fixture.setPilot(false)
      else if (change === 'team') fixture.setTeam(true)
      else fixture.setPrincipal(true)
      await page.clock.setSystemTime(Date.now() + 3_700_000)
      const renewal = page.waitForResponse(response => response.url().includes('/api/auth/refresh'))
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await renewal
      fixture.release(); await fixture.waitForReleasedReplies()
      await page.waitForFunction(() => ![...document.querySelectorAll('[data-client-finance-context]')]
        .some(element => element.getBoundingClientRect().height > 0))
      assert.equal((await page.locator('body').innerText()).includes('Live Harbour Studio'), false)
      assert.ok(fixture.replyOutcomes.some(reply => reply.admitted === 'success'))
      evidence.push({ width: 390, name: 'mounted-' + change + '-retirement', url: page.url(),
        heldReplies: fixture.replyOutcomes })
    } finally { fixture.release(); await context.close() }
  }
  // Installed fixed-tab shells retain the route and safe title while Finance projects through Clients.
  {
    const fixture = createClientsFinanceFixture()
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    await context.addInitScript(() => {
      window.__financeBridge = []
      window.ReactNativeWebView = { postMessage: value => window.__financeBridge.push(JSON.parse(value)) }
      window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone',
        screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] }
    })
    try {
      await page.goto(adminUrl + fixture.path())
      await page.getByText('Finance records could not be read. Try again.', { exact: true }).waitFor()
      await page.waitForFunction(path => window.__financeBridge.some(message => message.type === 'nessie:screen'
        && message.path === path && message.section === 'comms' && message.hasBack), fixture.path())
      const bars = await page.evaluate(() => window.__financeBridge.filter(message => message.type === 'nessie:screen'))
      assert.ok(bars.some(message => message.title === 'Client Finance'))
      evidence.push({ width: 390, name: 'native-fixed-tabs', url: page.url(), bars })
    } finally { await context.close() }
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const fixture = createClientsFinanceFixture(); fixture.setLocale(locale); fixture.setLong(true)
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales', locale, 'finance.json'), 'utf8'))
      await page.goto(adminUrl + fixture.path())
      const nativeCopy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales', locale,
        'financeNativeSummary.json'), 'utf8'))
      await page.getByText(nativeCopy.state.unavailable, { exact: true }).waitFor()
      await page.evaluate(() => { document.documentElement.style.zoom = '2' })
      await page.locator('[data-client-finance-context] h2').scrollIntoViewIfNeeded()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        locale + ': enlarged client context must fit the phone width')
      await page.screenshot({ path: resolve(shots, '390-zoom-top-' + locale + '.png'), fullPage: true })
      const drafts = page.getByRole('button', { name: copy.drafts.clientDrafts, exact: true })
      await drafts.scrollIntoViewIfNeeded(); await drafts.focus()
      assert.equal(await drafts.evaluate(element => element === document.activeElement), true)
      assert.ok(await drafts.evaluate(element => {
        const box = element.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && element.scrollWidth <= element.clientWidth
      }), locale + ': full draft action must remain inside the viewport')
      await page.screenshot({ path: resolve(shots, '390-zoom-drafts-' + locale + '.png'), fullPage: true })
      const action = page.getByRole('button', { name: copy.live.openClient, exact: true })
      await action.scrollIntoViewIfNeeded(); await action.focus()
      assert.equal(await action.evaluate(element => element === document.activeElement), true)
      assert.ok(await action.evaluate(element => {
        const box = element.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && element.scrollWidth <= element.clientWidth
      }), locale + ': lower reciprocal action must remain inside the viewport')
      assert.equal((await page.locator('body').innerText()).includes('drafts.contextHint'), false)
      await page.screenshot({ path: resolve(shots, '390-zoom-' + locale + '.png'), fullPage: true })
      evidence.push({ width: 390, name: 'zoom-' + locale, captures: ['top', 'drafts', 'lower'], url: page.url() })
    } finally { await context.close() }
  }
  completed = true
} finally {
  try {
    await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({ revision, host: process.env.COMPUTERNAME,
      fixture: 'clients-finance-v1', completed, evidence }, null, 2))
  } finally { await browser.close(); await admin.stop() }
}
