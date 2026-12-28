import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { hostname } from 'node:os'
import { execFileSync } from 'node:child_process'
import { chromium } from 'playwright-core'
import { adminUrl, startAdmin, warmAdmin } from '../connected-mail/servers.mjs'
import { createCommsPage } from '../comms/page.mjs'
import { settled } from '../deepcrm-tools/helpers.mjs'
import { inspectFinancePrivacy } from '../clients-finance/privacy.mjs'
import { createFinanceDraftFixture, fixtureContent, fixtureDraftId } from './fixtures.mjs'
import { ticketEvidenceJourney } from './evidence-journey.mjs'
import { mainDraftJourney, storageAndReceiptJourney, newIntentJourney, conflictJourney, deleteDraftJourney } from './journeys.mjs'
process.env.NESSIE_CRM_PERSON_E2E_FIXTURE = '1'
process.env.NESSIE_DEEPCRM_TOOLS_E2E_FIXTURE = '1'
const repo = resolve(import.meta.dirname, '../../..')
const target = process.env.FINANCE_DRAFTS_SHOTS_DIR
const relation = target ? relative(repo, resolve(target)) : ''
// A sibling named ..evil is a child, not an external directory. Cross-drive absolute relatives are external.
const external = relation === '..' || relation.startsWith('..' + sep) || isAbsolute(relation)
if (!target || !isAbsolute(target) || !external)
  throw new Error('Set FINANCE_DRAFTS_SHOTS_DIR to an absolute evidence directory outside this checkout')
const shots = resolve(target)
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim()
const evidence = []; const failures = []
let completed = false; let browser; let admin
await mkdir(shots, { recursive: true })
try {
  admin = await startAdmin()
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined })
  await warmAdmin(browser, '/finance')
  for (const width of [1280, 390]) {
    const fixture = createFinanceDraftFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const take = async (name, loaded, source = page) => {
      await loaded.waitFor({ state: 'visible' }); await settled(source)
      assert.equal(await source.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        width + ' ' + name + ': horizontal overflow')
      await source.screenshot({ path: resolve(shots, width + '-' + name + '.png'), fullPage: true })
      evidence.push({ width, name, url: source.url() })
    }
    try {
      await mainDraftJourney({ page, fixture, adminUrl, take })
      await storageAndReceiptJourney({ page, fixture, adminUrl, take })
      await newIntentJourney({ page, fixture, adminUrl, take })
      await conflictJourney({ page, context, fixture, adminUrl, take })
      await deleteDraftJourney({ page, fixture, adminUrl, take })
      assert.deepEqual(errors, []); assert.deepEqual(fixture.unhandled, [], 'Unknown reads must fail')
    } catch (error) {
      await page.screenshot({ path: resolve(shots, width + '-failed-main.png'), fullPage: true })
      failures.push({ width, url: page.url(), body: await page.locator('body').innerText(),
        unhandled: fixture.unhandled, error: String(error) }); throw error
    } finally { fixture.release(); fixture.releaseDraftReads(); await context.close() }
  }
  for (const width of [1280, 390]) {
    const fixture = createFinanceDraftFixture()
    const { page, context } = await createCommsPage(browser, fixture, width, 900)
    const take = async (name, locator) => {
      await locator.waitFor(); await settled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await page.screenshot({ path: resolve(shots, width + '-' + name + '.png'), fullPage: true })
      evidence.push({ width, name, url: page.url() })
    }
    try {
      await ticketEvidenceJourney({ page, fixture, adminUrl, take, privacySource: '/@fs/'
        + repo.replaceAll('\\', '/') + '/packages/site-agent-browser/src/index.ts' })
      assert.deepEqual(fixture.unhandled, [])
    } catch (error) {
      await page.screenshot({ path: resolve(shots, width + '-failed-evidence.png'), fullPage: true })
      failures.push({ width, url: page.url(), body: await page.locator('body').innerText(),
        unhandled: fixture.unhandled, error: String(error) }); throw error
    } finally { fixture.releaseEvidenceSelection(); fixture.releaseEvidenceBytes(); await context.close() }
  }
  const capture = async (page, name) => {
    await settled(page)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    await page.screenshot({ path: resolve(shots, '390-' + name + '.png'), fullPage: true })
    evidence.push({ width: 390, name, url: page.url() })
  }
  // One inventory component owns team paging and the complete explicit native client filter.
  {
    const fixture = createFinanceDraftFixture()
    for (let i = 1; i <= 27; i++) fixture.seed('10000000-0000-4000-8000-' + String(i).padStart(12, '0'))
    const other = fixtureContent(fixture.reference('business', 'record-2'))
    other.billTo.commercial.legalName.value = 'Other retained legal party'
    fixture.seed('20000000-0000-4000-8000-000000000001', other)
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      await page.goto(adminUrl + '/finance/live/drafts')
      await page.getByRole('button', { name: 'Resume draft', exact: true }).first().waitFor()
      const next = page.getByRole('button', { name: /Next page/ })
      await next.click(); await page.waitForURL(url => url.searchParams.has('afterId'))
      await page.getByText('Other retained legal party', { exact: true }).waitFor()
      const ref = fixture.reference('business', 'record-2')
      const filter = new URLSearchParams({ authorityBindingId: ref.authorityBindingId,
        nativeObjectId: ref.nativeObjectId, nativeRecordId: ref.nativeRecordId })
      await page.goto(adminUrl + fixture.path('business', 'record-2'))
      await page.locator('[data-client-finance-context]').getByRole('button', { name: 'View drafts', exact: true }).click()
      await page.waitForURL(url => url.pathname === '/finance/live/drafts' && url.searchParams.toString() === filter.toString())
      await page.getByText('Other retained legal party', { exact: true }).waitFor()
      await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
      await page.getByText('Drafts for Live Harbour Studio', { exact: true }).waitFor()
      await page.getByText('Bill-to names below are saved document content.', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Resume draft', exact: true }).count(), 1)
      await capture(page, 'explicit-client-filter')
      fixture.setCapabilitiesState('denied'); fixture.setFailure('denied')
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByText('Filtered to the client reference in this link. Current client details are unavailable.',
        { exact: true }).waitFor()
      await page.getByText('Other retained legal party', { exact: true }).waitFor()
      assert.equal(await page.getByText('Drafts for Live Harbour Studio', { exact: true }).count(), 0)
      await capture(page, 'client-filter-crm-denied')
      fixture.setCapabilitiesState(null); fixture.setFailure(null)
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByText('Drafts for Live Harbour Studio', { exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'New invoice draft', exact: true }).click()
      await page.getByText('Saved to Finance.', { exact: true }).waitFor()
      const createdId = new URL(page.url()).pathname.split('/').at(-1)
      assert.equal(fixture.rows.get(createdId).content.billTo.reference.nativeRecordId, 'record-2')
      evidence.push({ name: 'team-inventory-paging-exact-client-filter-and-new-intent' })
      await page.goto(adminUrl + '/finance/live/drafts?authorityBindingId=' + ref.authorityBindingId)
      await page.getByText(/draft address or client filter is incomplete or invalid/).waitFor()
      await capture(page, 'invalid-client-filter')
      assert.equal(await page.getByRole('button', { name: 'New invoice draft', exact: true }).count(), 0)
      await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
      await page.getByRole('button', { name: 'Clear filters', exact: true }).click()
      await page.waitForURL(url => url.pathname === '/finance/live/drafts' && !url.search)
      await page.getByRole('button', { name: 'Resume draft', exact: true }).first().waitFor()
      fixture.setPaging(true)
      fixture.expireNextCursor()
      await page.goto(adminUrl + '/finance/live/drafts?authorityBindingId=' + ref.authorityBindingId)
      await page.getByRole('button', { name: /^Filters(?: \(\d+\))?$/ }).click()
      await page.getByRole('button', { name: 'Choose client', exact: true }).click()
      const picker = page.getByRole('dialog', { name: 'Choose client', exact: true })
      const search = picker.getByRole('searchbox', { name: 'Search clients', exact: true })
      await search.waitFor()
      const startUrl = page.url()
      const previousWrites = fixture.attempts.length
      assert.deepEqual(await picker.getByRole('combobox').locator('option').evaluateAll(options =>
        options.map(option => option.value)), ['business', 'person'])
      await search.fill('Live Harbour')
      await picker.getByRole('button', { name: 'Next page', exact: true }).click()
      await picker.getByText('This page has expired. Start browsing again.', { exact: true }).waitFor()
      await picker.getByRole('button', { name: 'Retry', exact: true }).click()
      const firstClient = picker.getByRole('button').filter({ hasText: 'one@example.invalid' })
      await firstClient.waitFor()
      const request = fixture.calls.filter(call => call.pathname === '/api/v1/finance/clients').at(-1)
      assert.equal(request.query.cursor, undefined)
      assert.equal(request.query.query, 'Live Harbour')
      assert.equal(await search.inputValue(), 'Live Harbour')
      fixture.setFailure('not_found')
      await firstClient.click()
      await picker.getByText('This client is unavailable or you do not have access.', { exact: true }).waitFor()
      fixture.setFailure(null)
      await picker.getByRole('button', { name: 'Choose client', exact: true }).click()
      await firstClient.waitFor()
      assert.equal(page.url(), startUrl)
      assert.equal(await search.inputValue(), 'Live Harbour')
      assert.equal(fixture.attempts.length, previousWrites)
      await firstClient.click()
      await page.waitForURL(url => url.searchParams.get('nativeRecordId') === 'record-1')
      evidence.push({ name: 'expired-client-page-and-vanished-selection-recovery' })
      await page.goto(adminUrl + '/finance/live/drafts/malformed')
      await page.getByText(/not valid|invalid|could not|unavailable/i).first().waitFor()
      assert.equal(await page.locator('[data-finance-mock]').count(), 0)
    } finally { await context.close() }
  }
  // Current View independently admits retained content and receipt recovery; action visibility is not a grant.
  {
    const fixture = createFinanceDraftFixture(); fixture.setActions({ create: false, edit: false, revoke: false })
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      await page.goto(adminUrl + '/finance/live/drafts')
      await page.getByRole('button', { name: 'Resume draft', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'New invoice draft', exact: true }).count(), 0)
      await page.getByRole('button', { name: 'Resume draft', exact: true }).click()
      const legal = page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first(); await legal.waitFor()
      assert.equal(await legal.isDisabled(), true); assert.equal(fixture.attempts.length, 0)
      await capture(page, 'view-only')
      const privacy = await inspectFinancePrivacy(page, '/@fs/' + repo.replaceAll('\\', '/')
        + '/packages/site-agent-browser/src/index.ts')
      evidence.push({ name: 'view-only-private-observation', controls: privacy.controls, disposition: privacy.disposition })
    } finally { await context.close() }
  }
  // Freeze a successful read at request start, then deliver after its 30-second admission window.
  {
    const fixture = createFinanceDraftFixture()
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    await page.clock.install()
    try {
      await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId)
      await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor()
      fixture.holdDraftReads()
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await fixture.waitForDraftRead(); await page.clock.fastForward(31_001)
      await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).first().waitFor({ state: 'detached' })
      fixture.setView(false)
      // Observe a new authoritative denial independently of the old held success.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await page.getByText(/You do not have current access/).waitFor()
      fixture.releaseDraftReads(); await fixture.waitForDraftDelivery(); await settled(page)
      assert.equal(await page.getByRole('textbox', { name: 'Name on this draft', exact: true }).count(), 0)
      assert.equal(fixture.attempts.length, 0)
      await capture(page, 'view-revoked')
      evidence.push({ name: 'request-start-expiry-and-view-revocation', delivered: fixture.delivered })
    } catch (error) {
      await page.screenshot({ path: resolve(shots, '390-failed-expiry.png'), fullPage: true })
      failures.push({ name: 'expiry', body: await page.locator('body').innerText(), error: String(error) })
      throw error
    } finally { fixture.releaseDraftReads(); await context.close() }
  }
  // Source-file denial remains separate from retained document access.
  {
    const fixture = createFinanceDraftFixture(); const content = fixtureContent(fixture.reference('business'))
    content.evidence = [{ attachmentId: '66666666-6666-4666-8666-666666666666', purpose: 'supporting' }]
    fixture.seed(fixtureDraftId, content); fixture.denyMetadata(true)
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId + '?tab=files')
      await page.getByText('You don’t currently have access to this linked file. The link is kept on the draft.',
        { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Download', exact: true }).count(), 0)
      await capture(page, 'file-metadata-denied')
      evidence.push({ name: 'original-source-file-metadata-denial' })
      fixture.denyMetadata(false)
      await page.getByRole('alert').filter({ hasText: 'access to this linked file' }).getByRole('button').click()
      const download = page.getByRole('button', { name: 'Download', exact: true })
      await download.waitFor(); fixture.denyFiles(true); await download.click()
      await page.getByText('The file could not be downloaded. Your draft and file link are unchanged.', { exact: true }).waitFor()
      await capture(page, 'file-bytes-denied')
      evidence.push({ name: 'original-source-file-byte-denial-after-permitted-metadata' })
    } finally { await context.close() }
  }
  for (const locale of ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const fixture = createFinanceDraftFixture(); fixture.setLocale(locale); fixture.setLong(true)
    fixture.rows.get(fixtureDraftId).content.billTo.commercial.legalName.value = 'Long historical legal name '.repeat(15)
    const copy = JSON.parse(await readFile(resolve(repo, 'admin/src/i18n/locales', locale, 'finance.json'), 'utf8'))
    const { page, context } = await createCommsPage(browser, fixture, 390, 900)
    try {
      await context.addInitScript(() => {
        window.__draftBars = []
        window.ReactNativeWebView = { postMessage: value => window.__draftBars.push(JSON.parse(value)) }
        window.__nessieNativeShell = { platform: 'ios', formFactor: 'phone',
          screenSections: ['channels', 'comms', 'projects', 'knowledge', 'admin', 'search'] }
      })
      await page.goto(adminUrl + '/finance/live/drafts/' + fixtureDraftId)
      const legal = page.getByRole('textbox', { name: copy.drafts.nameOnDraft, exact: true }).first()
      await legal.waitFor(); await legal.focus()
      assert.equal(await legal.evaluate(element => document.activeElement === element), true)
      await page.keyboard.press('Tab')
      await page.evaluate(() => { document.documentElement.style.zoom = '2' })
      assert.equal((await page.locator('body').innerText()).includes('drafts.fields.'), false)
      await page.waitForFunction(title => window.__draftBars.some(bar => bar.type === 'nessie:screen'
        && bar.title === title && bar.section === 'comms' && bar.hasBack), copy.drafts.editorTitle)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
        locale + ': enlarged draft must fit the phone width')
      await page.screenshot({ path: resolve(shots, '390-zoom-' + locale + '.png'), fullPage: true })
      for (const [name, control] of [
        ['copy-name', page.getByRole('button', { name: copy.drafts.copyName, exact: true }).first()],
        ['saved-name', legal],
        ['country', page.getByRole('textbox', { name: copy.drafts.fields.countryCode, exact: true }).first()],
      ]) {
        await control.scrollIntoViewIfNeeded(); await control.focus()
        assert.equal(await control.evaluate(element => element === document.activeElement), true)
        assert.ok(await control.evaluate(element => {
          const box = element.getBoundingClientRect()
          return box.left >= 0 && box.right <= innerWidth
            && (element.tagName !== 'BUTTON' || element.scrollWidth <= element.clientWidth)
        }), locale + ': enlarged lower ' + name + ' must fit')
        if (name === 'country') await page.getByText(copy.drafts.countryHint, { exact: true }).first().scrollIntoViewIfNeeded()
        await page.screenshot({ path: resolve(shots, '390-zoom-' + name + '-' + locale + '.png'), fullPage: true })
        evidence.push({ name: 'locale-zoom-lower-' + name + '-' + locale, url: page.url() })
      }
      evidence.push({ name: 'locale-keyboard-zoom-native-' + locale, bars: await page.evaluate(() => window.__draftBars) })
    } finally { await context.close() }
  }
  completed = true
} catch (error) {
  failures.push({ name: error.name, message: error.message }); throw error
} finally {
  try {
    await writeFile(resolve(shots, 'evidence.json'), JSON.stringify({ revision, host: hostname(),
      fixture: 'finance-drafts-real-router-v1', completed, evidence, failures }, null, 2))
  } finally { if (browser) await browser.close(); if (admin) await admin.stop() }
}
