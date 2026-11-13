import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT, databaseUrl } from '../navigation/lib/config.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { readDeepWaterBriefRun } from '@nessie/runtime'
import { walkSavedResearchReader } from './stages-reader.mjs'
import { openResearchStageSeed } from './stages-real-seed.mjs'

// No upstream credentials or paid work. The owned API has no signer; the seed's
// in-process watch receives only deterministic status/report replies.
for (const name of ['LEDGER_PROXY_TOKEN', 'LEDGER_DEEPWATER_MCP_URL', 'LEDGER_PUBLIC_URL', 'UOA_BASE_URL',
  'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64', 'UOA_CONFIG_URL', 'UOA_DOMAIN']) {
  delete process.env[name]
}
Object.assign(process.env, { NESSIE_MODE: 'local', NESSIE_DB_URL: databaseUrl(), NESSIE_MODEL_API_KEY: 'navigation-e2e' })
const shots = resolve(process.env.RESEARCH_CARD_SCREENSHOT_DIR ?? resolve(REPO_ROOT, '.evidence/research-stages-real'))
let api, admin, browser, ledger, activePage, seed, journeyError
const written = { connectorId: null, organizationId: null, runIds: [], teamId: null }
try {
  api = await startApi({ reuseExisting: false })
  assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
  admin = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  // This public fixture value is visible only to the in-process doubled transport.
  process.env.LEDGER_PROXY_TOKEN = 'lk_stage_fixture'
  ledger = openResearchStageSeed()
  seed = await seedTeam(api)
  const me = await call('/api/auth/me', { token: seed.token })
  const channel = seed.channels[0]
  const ids = { channelId: channel.id, threadId: channel.defaultThreadId, userId: me.user.id,
    organizationId: me.context.organizationId, teamId: seed.team.id }
  Object.assign(written, { organizationId: ids.organizationId, teamId: ids.teamId })
  written.connectorId = await ledger.enableTeam(ids)
  const openRun = async (topic) => {
    const brief = { ...await ledger.openBrief({ ...ids, connectorId: written.connectorId, topic }),
      organizationId: ids.organizationId }
    written.runIds.push(brief.runId)
    await ledger.launchBrief(ids.organizationId, brief)
    return brief
  }
  browser = await launchBrowser()
  await mkdir(shots, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: 844 }, hasTouch: width === 390, colorScheme: 'light', locale: 'en-GB',
    })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), seed.token)
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date('2026-09-23T10:00:00.000Z'))
    activePage = page
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(60_000)
    page.setDefaultNavigationTimeout(120_000)
    const current = page.locator('[data-phone-navigation-layer="current"]')
    const thread = `${ADMIN_URL}/channels/${channel.id}/threads/${channel.defaultThreadId}`
    // A bounded follow-up can execute the newly added terminal-success journey alone.
    if (process.env.RESEARCH_STAGES_SCENARIO !== 'full-success') {
      const full = await openRun(`Heat pumps full ${width}`)
      await ledger.update(full, ['active', 'pending', 'pending', 'pending', 'pending'])
      await page.goto(thread, { waitUntil: 'domcontentloaded' })
      const card = current.getByTestId('research-card').filter({ hasText: full.topic }).first()
      await card.locator('[data-stage="setup"][data-state="active"]').waitFor()
      await card.screenshot({ path: resolve(shots, `production-setup-${width}.png`) })
      await ledger.update(full, ['completed', 'completed', 'active', 'active', 'pending'])
      await card.locator('[data-stage="research"][data-state="active"]').waitFor()
      assert.equal(await card.locator('[aria-current="step"]').count(), 2)
      await ledger.update(full, ['completed', 'completed', 'completed', 'completed', 'active'])
      await card.getByRole('link', { name: 'Open summary', exact: true }).waitFor()
      await card.getByText('Compiling final report', { exact: true }).waitFor()
      assert.equal(await card.locator('[data-stage]').count(), 5)
      const summaryHref = await card.getByRole('link', { name: 'Open summary', exact: true }).getAttribute('href')
      const openSummary = async (label) => {
        await card.getByRole('link', { name: 'Open summary', exact: true }).click()
        await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
        const prose = current.getByTestId('research-report-reader').locator('.admin-message-markdown')
        await prose.locator('h1').filter({ hasText: 'Heat pumps in Victorian terraces' }).waitFor()
        assert.equal(await prose.locator('strong').innerText(), 'Check insulation first.')
        assert.equal(
          await prose.getByRole('link', { name: 'field trials', exact: true }).getAttribute('href'),
          'https://example.com/trial',
        )
        assert.match(await prose.locator('pre code').innerText(), /Keep the existing radiators/)
        assert.equal(await prose.locator('th').count(), 2)
        assert.equal(await page.getByText('Preview unavailable').count(), 0)
        await page.screenshot({ path: resolve(shots, `${label}-${width}.png`) })
        await page.goBack({ waitUntil: 'domcontentloaded' })
        await card.getByRole('link', { name: 'Open summary', exact: true }).waitFor()
      }
      await card.screenshot({ path: resolve(shots, `production-final-summary-ready-${width}.png`) })
      await openSummary('production-summary-open')
      await page.reload({ waitUntil: 'domcontentloaded' })
      assert.equal(await card.getByRole('link', { name: 'Open summary', exact: true }).getAttribute('href'), summaryHref)
      await card.locator('[data-stage="final_report"][data-state="active"]').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await ledger.update(full, ['completed', 'completed', 'completed', 'completed', 'failed'], { terminal: 'failed' })
      await card.getByText('Didn’t finish', { exact: true }).waitFor()
      await openSummary('production-summary-after-failure')

      const cancelled = await openRun(`Heat pumps cancelled ${width}`)
      await ledger.update(cancelled, ['completed', 'completed', 'completed', 'completed', 'active'])
      await ledger.update(cancelled, ['completed', 'completed', 'completed', 'completed', 'stopped'],
        { terminal: 'cancelled' })
      const cancelledCard = current.getByTestId('research-card').filter({ hasText: cancelled.topic }).first()
      await cancelledCard.getByText('Cancelled', { exact: true }).waitFor()
      assert.equal(await cancelledCard.locator('[aria-current="step"]').count(), 0)
      await cancelledCard.screenshot({ path: resolve(shots, `production-cancelled-${width}.png`) })
      console.log('cancelled summary doorway',
        await cancelledCard.getByRole('link', { name: 'Open summary', exact: true }).getAttribute('href'))
      await cancelledCard.getByRole('link', { name: 'Open summary', exact: true }).click()
      await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
      await page.goBack({ waitUntil: 'domcontentloaded' })
      await openSummary('production-existing-summary-reopened')

      const summary = await openRun(`Heat pumps summary only ${width}`)
      const before = ledger.calls.length
      await ledger.update(summary, ['completed', 'completed', 'completed', 'completed', 'skipped'],
        { tier: 'summary', terminal: 'complete' })
      const summaryCard = current.getByTestId('research-card').filter({ hasText: summary.topic }).first()
      await summaryCard.getByText('Finished', { exact: true }).waitFor()
      assert.equal(await summaryCard.locator('[data-stage]').count(), 4)
      assert.equal(await summaryCard.locator('[data-stage="final_report"]').count(), 0)
      assert.doesNotMatch(await summaryCard.innerText(), /full report could not be written/)
      assert.equal(ledger.calls.slice(before).filter((call) => call.tool === 'research_report').length, 1)
      assert.equal(ledger.calls.slice(before).some((call) => call.args.kind === 'summary'), false)
      await summaryCard.screenshot({ path: resolve(shots, `production-summary-only-${width}.png`) })
      await summaryCard.getByRole('link', { name: 'Open summary', exact: true }).click()
      await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
      await page.screenshot({ path: resolve(shots, `production-summary-only-document-${width}.png`) })
    }
    const finished = await openRun(`Heat pumps completed full ${width}`)
    await ledger.update(finished, ['completed', 'completed', 'completed', 'completed', 'active'])
    await page.goto(thread, { waitUntil: 'domcontentloaded' })
    const finishedCard = current.getByTestId('research-card').filter({ hasText: finished.topic }).first()
    const summaryLink = finishedCard.getByRole('link', { name: 'Open summary', exact: true })
    await summaryLink.waitFor()
    const savedSummaryHref = await summaryLink.getAttribute('href')
    await ledger.update(finished, ['completed', 'completed', 'completed', 'completed', 'completed'],
      { terminal: 'complete' })
    await finishedCard.getByText('Finished', { exact: true }).waitFor()
    assert.equal(await finishedCard.locator('[data-stage][data-state="completed"]').count(), 5)
    assert.equal(await finishedCard.locator('[aria-current="step"]').count(), 0)
    const finalLink = finishedCard.getByRole('link', { name: 'Open the full report in Documents', exact: true })
    await finalLink.waitFor()
    const finalHref = await finalLink.getAttribute('href')
    assert.notEqual(finalHref, savedSummaryHref, 'full report is separately persisted from the early summary')
    await finishedCard.screenshot({ path: resolve(shots, `production-full-completed-${width}.png`) })
    await finalLink.click()
    await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await current.getByRole('cell', { name: 'Heat-loss survey', exact: true }).first().waitFor()
    assert.equal(await page.getByText('Preview unavailable').count(), 0)
    await page.screenshot({ path: resolve(shots, `production-full-document-${width}.png`) })
    const saved = await readDeepWaterBriefRun(ledger.prisma, {
      organizationId: ids.organizationId, runId: finished.runId,
    })
    await walkSavedResearchReader({ page, current, pageId: saved.knowledgePageId, token: seed.token, width, shots })
    await page.goBack({ waitUntil: 'domcontentloaded' })
    await finalLink.waitFor()
    assert.equal(await summaryLink.getAttribute('href'), savedSummaryHref)
    assert.equal(await finalLink.getAttribute('href'), finalHref)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
    await context.close()
    const journey = process.env.RESEARCH_STAGES_SCENARIO === 'full-success' ? 'full-success follow-up' : 'all stages journeys'
    console.log(`research-stages-real: ${journey} passed at ${width}px`)
  }
} catch (error) {
  journeyError = error
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(shots, 'production-failure.png'), fullPage: true })
    console.error('failed document location', activePage.url())
    console.error(await activePage.locator('body').innerText())
  }
  throw error
} finally {
  try {
    await browser?.close()
    const cleanupErrors = []
    for (const pageId of ledger?.pageIds ?? []) {
      try { await call(`/api/knowledge-base/pages/${pageId}`, { method: 'DELETE', token: seed.token }) }
      catch (error) { cleanupErrors.push(error) }
    }
    if (ledger && written.organizationId) await ledger.cleanup(written)
    if (cleanupErrors.length) {
      if (journeyError) console.error('research-stages cleanup errors', cleanupErrors)
      else throw new AggregateError(cleanupErrors, 'research-stages cleanup failed')
    }
  } finally {
    await ledger?.close()
    await stopProcess(admin)
    await stopProcess(api)
  }
}
