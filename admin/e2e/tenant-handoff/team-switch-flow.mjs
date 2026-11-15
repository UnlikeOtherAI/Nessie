import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createAdminProxy } from './admin-proxy.mjs'
import { APP, SOURCE_ORIGIN, SOURCE_URL, TARGET_ORIGIN, TARGET_URL, PROVIDER,
  SLOT_A, USER_A, TARGET, TARGET_LOCAL_ORG, TARGET_LOCAL_PROJECT, installTeamSwitchFixture } from './team-switch-fixture.mjs'

export const TEAM_SWITCH_SCENARIOS = ['tenant-switch', 'tenant-switch-cancel', 'tenant-switch-refused',
  'tenant-switch-no-membership', 'tenant-switch-hostgate', 'tenant-switch-address-null', 'tenant-switch-stale-lookup',
  'tenant-switch-address-outage', 'tenant-switch-handoff-outage']

const waitForGate = async (gate, name) => {
  let timer
  try {
    await Promise.race([gate.started.promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`The ${name} boundary did not start`)), 120_000)
    })])
  } finally { clearTimeout(timer) }
}

export const runTeamSwitchFlow = async (browser, scenario, width, output) => {
  assert.ok(TEAM_SWITCH_SCENARIOS.includes(scenario), 'choose a declared team-switch scenario')
  const before = process.env.NESSIE_TEAM_SWITCH_BEFORE === '1'
  const retriesOutage = ['tenant-switch-address-outage', 'tenant-switch-handoff-outage'].includes(scenario)
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 },
    locale: 'en-GB', reducedMotion: 'reduce' })
  const fixture = await installTeamSwitchFixture({ context, scenario, before, proxy: createAdminProxy(context) })
  const page = await context.newPage()
  page.setDefaultTimeout(60_000)
  page.setDefaultNavigationTimeout(120_000)
  await page.routeWebSocket('**/*', socket => socket.onMessage(() => {}))
  const errors = []
  const documents = []
  const screenshots = []
  let failed = false
  const pending = new Map()
  const failedResources = []
  const safeAddress = request => { const url = new URL(request.url()); return url.origin + url.pathname }
  page.on('request', request => pending.set(request, safeAddress(request)))
  page.on('requestfinished', request => pending.delete(request))
  page.on('requestfailed', request => { failedResources.push(safeAddress(request)); pending.delete(request) })
  page.on('response', response => {
    if (response.status() >= 400) failedResources.push(`${response.status()} ${safeAddress(response.request())}`)
  })
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const url = new URL(request.url())
      documents.push(url.origin + url.pathname)
    }
  })
  const shot = async state => {
    const name = `${scenario}-${before ? 'before' : 'after'}-${state}-${width}.png`
    await page.screenshot({ path: resolve(output, name), fullPage: false })
    screenshots.push(name)
  }
  const identity = () => page.evaluate(() => {
    const stored = localStorage.getItem('nessie.admin.token')
    const claims = stored ? JSON.parse(atob(stored.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) : null
    return { userId: claims?.sub, slot: JSON.parse(localStorage.getItem('nessie.admin.account-slot'))?.slot }
  })
  const assertSource = async () => assert.deepEqual(await identity(), { userId: USER_A, slot: SLOT_A })
  const assertTargetScope = async () => assert.deepEqual(await page.evaluate(() => {
    const claims = JSON.parse(atob(localStorage.getItem('nessie.admin.token').split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return { organizationId: claims.org, projectId: claims.proj }
  }), { organizationId: TARGET_LOCAL_ORG, projectId: TARGET_LOCAL_PROJECT })
  // The one waiting card, centred. A wait below the appearance boundary says
  // “Opening your team…”; one above it, while the session is still being
  // restored on a new document, keeps the status line's place unfilled.
  const assertCenteredOpening = async ({ worded = true } = {}) => {
    if (before) return
    // Only the app draws the status region; index.html's first paint has the card without it.
    await page.locator('.entry-stage [role="status"]').waitFor({ state: 'attached' })
    const message = worded
      ? page.locator('.entry-stage p.team-opening__message', { hasText: 'Opening your team…' })
      : page.locator('.entry-stage .team-opening__message.team-opening__pending')
    await message.waitFor()
    if (!worded) assert.equal(await page.getByText('Opening your team…', { exact: true }).count(), 0)
    const box = await message.boundingBox()
    assert.ok(box, 'the status line must be visible')
    assert.ok(Math.abs(box.x + box.width / 2 - width / 2) < 24, 'the status line must be horizontally centered')
    assert.ok(Math.abs(box.y + box.height / 2 - (width === 390 ? 844 : 900) / 2) < 180,
      'the status line belongs in the centered card, not a page corner')
  }
  const assertPreserved = () => {
    assert.equal(fixture.counters.unrelatedReads, 0, 'ambient canonical account B is never consulted')
    assert.equal(fixture.counters.revocations, 0)
    assert.equal(fixture.counters.wrongTeamReads, 0)
    assert.deepEqual(errors, [])
  }
  const assertCounters = () => {
    assert.equal(fixture.counters.sourceSwitches, retriesOutage ? 2 : 1)
    assert.equal(fixture.counters.canonicalSwitches, before ? 1 : 0, 'canonical entry must not repeat the refused switch')
    assertPreserved()
  }
  try {
    const automatic = scenario === 'tenant-switch-hostgate'
    const assertSourceOpening = async () => {
      await assertCenteredOpening()
      if (before || automatic) return
      await page.locator('.entry-stage .team-opening__card').waitFor()
      await page.getByRole('heading', { name: TARGET.label, exact: true }).waitFor()
      assert.equal(await page.getByRole('menu').isVisible(), false, 'opening hides the source picker')
    }
    await page.goto(automatic ? TARGET_URL : SOURCE_URL, { waitUntil: 'domcontentloaded' })
    await page.bringToFront()
    if (!automatic) {
      await page.locator('.admin-shell').waitFor()
      await page.locator('.entry-stage').waitFor({ state: 'detached' })
      await assertSource()
      await shot('source-app')
      await page.getByRole('button', { name: 'Switch team', exact: true }).click()
      await shot('source-picker')
      await page.getByRole('menu').getByRole('button', { name: TARGET.label, exact: true }).click()
    }
    await waitForGate(fixture.gates.switch, 'source switch')
    await assertSourceOpening()
    await shot('source-opening')
    fixture.gates.switch.finish.release()
    if (['tenant-switch-address-null', 'tenant-switch-address-outage', 'tenant-switch-handoff-outage'].includes(scenario)) {
      await page.getByRole('alert').waitFor()
      if (!before) {
        await page.locator('.entry-stage').waitFor({ state: 'detached' })
        await page.getByRole('menu').waitFor()
        assert.equal(await page.getByRole('menu').getByRole('button', { name: TARGET.label, exact: true }).isEnabled(), true)
      }
      await shot('source-address-unavailable')
      await assertSource()
      if (!before) await page.getByRole('alert').filter({ hasText: scenario === 'tenant-switch-address-null'
        ? 'This team is unavailable or your access has changed.' : 'Check your connection and refresh' }).waitFor()
      assert.equal(fixture.counters.sourceHandoffs, scenario === 'tenant-switch-handoff-outage' ? 1 : 0)
      assert.equal(fixture.counters.authorizations, 0)
      assert.equal(fixture.counters.canonicalSwitches, 0)
      assert.equal(new URL(page.url()).origin, SOURCE_ORIGIN)
      assertPreserved()
      if (!retriesOutage) return
      // An explicit second selection retries the same team once the service recovers.
      await page.getByRole('menu').getByRole('button', { name: TARGET.label, exact: true }).click()
    }
    if (before && automatic) {
      await page.waitForURL(url => url.origin === APP)
      await page.getByText('This address could not be opened with your current session.', { exact: true }).waitFor()
      await shot('canonical-wrong-account-error')
      assert.ok(fixture.counters.unrelatedReads > 0, 'base automatic entry loses source-account provenance')
      assert.equal(fixture.counters.sourceHandoffs, 0)
      assert.equal(fixture.counters.authorizations, 0)
      assert.equal(fixture.counters.revocations, 0)
      assert.equal(fixture.counters.wrongTeamReads, 0)
      assert.deepEqual(errors, [])
      return
    }
    await waitForGate(fixture.gates.sourceMint, 'source handoff')
    await assertSourceOpening()
    await shot('source-handoff-opening')
    fixture.gates.sourceMint.finish.release()
    await waitForGate(fixture.gates.source, 'canonical source restoration')
    assert.equal(new URL(page.url()).origin, APP)
    assert.equal(new URL(page.url()).hash, '')
    assert.equal(await page.locator('.admin-shell').count(), 0)
    assert.equal(await page.getByRole('heading', { name: 'Sign in', exact: true }).count(), 0)
    if (!before) assert.equal(new URL(page.url()).searchParams.get('intent'), 'reauthorize-team')
    await assertCenteredOpening({ worded: false })
    await shot('canonical-restoring-source')
    fixture.gates.source.finish.release()
    await waitForGate(fixture.gates.targetLookup, 'canonical target membership')
    await assertSource()
    await assertCenteredOpening()
    await shot('canonical-opening-team')
    if (scenario === 'tenant-switch-stale-lookup') {
      const staleReply = fixture.waitForSourceTargetReply(page)
      await fixture.adoptOtherAccount(page)
      if (before) fixture.gates.targetLookup.finish.release()
      await page.getByText('This address could not be opened with your current session.', { exact: true }).waitFor()
      await shot('canonical-account-changed')
      fixture.gates.targetLookup.finish.release()
      await (await staleReply).finished()
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      // The delayed A answer must not launch authorization or restore A over
      // the account deliberately adopted through the real storage-event path.
      await page.getByText('This address could not be opened with your current session.', { exact: true }).waitFor()
      assert.notEqual((await identity()).userId, USER_A)
      assert.equal(fixture.counters.authorizations, 0)
      assert.equal(fixture.counters.canonicalSwitches, 0)
      assert.equal(fixture.counters.targetHandoffs, 0)
      assert.equal(fixture.counters.revocations, 0)
      assert.equal(fixture.counters.wrongTeamReads, 0)
      assert.deepEqual(errors, [])
      await shot('stale-target-answer-ignored')
      return
    }
    fixture.gates.targetLookup.finish.release()
    if (scenario === 'tenant-switch-no-membership') {
      await page.getByText('This address could not be opened with your current session.', { exact: true }).waitFor()
      await shot('canonical-no-membership')
      assert.equal(fixture.counters.authorizations, 0)
      assert.equal(fixture.counters.targetHandoffs, 0)
      assert.equal(fixture.counters.prematureTargetHandoffs, before ? 1 : 0)
      assert.equal(fixture.counters.canonicalSwitches, 0)
      await assertSource()
      assertPreserved()
      return
    }
    await page.waitForURL(url => url.origin === PROVIDER)
    await shot('provider')
    assert.equal(fixture.counters.targetHandoffs, 0)
    assert.equal(fixture.counters.canonicalSwitches, before ? 1 : 0)
    await page.getByRole('link', { name: 'Continue', exact: true }).click()
    if (scenario === 'tenant-switch-cancel') {
      await page.waitForURL(url => url.origin === APP && !url.search)
      await page.getByRole('alert').waitFor()
      await page.locator('.admin-shell').waitFor()
      await assertSource()
      await shot('cancelled-source-retained')
      assert.equal(fixture.counters.exchanges, 0)
      assert.equal(fixture.counters.targetHandoffs, 0)
      assert.equal(fixture.counters.authorizations, 1)
      assert.equal(await page.evaluate(() => sessionStorage.getItem('nessie.tenant-return')), null)
      assertCounters()
      return
    }
    await waitForGate(fixture.gates.exchange, 'fresh target exchange')
    assert.equal(new URL(page.url()).origin, APP)
    assert.equal(await page.locator('.admin-shell').count(), 0)
    await assertCenteredOpening()
    await shot('callback-opening-team')
    fixture.gates.exchange.finish.release()
    if (scenario === 'tenant-switch-refused') {
      await page.waitForURL(url => url.origin === APP && !url.search)
      await page.getByRole('alert').waitFor()
      await page.locator('.admin-shell').waitFor()
      await assertSource()
      await shot('authorization-refused-source-retained')
      assert.equal(fixture.counters.exchanges, 1)
      assert.equal(fixture.counters.targetHandoffs, 0)
      assert.equal(fixture.counters.authorizations, 1)
      assertCounters()
      return
    }
    await waitForGate(fixture.gates.target, 'destination restoration')
    assert.equal(new URL(page.url()).origin, TARGET_ORIGIN)
    assert.equal(new URL(page.url()).hash, '')
    assert.equal(await page.locator('.admin-shell').count(), 0)
    assert.equal(await page.getByRole('button', { name: 'Sign in', exact: true }).count(), 0)
    await assertCenteredOpening({ worded: false })
    await shot('destination-opening-team')
    fixture.gates.target.finish.release()
    await page.locator('.admin-shell').waitFor()
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    const teamButton = page.getByRole('button', { name: 'Switch team', exact: true })
    assert.equal(await teamButton.getAttribute('title'), `Team: ${TARGET.label}`)
    await assertSource()
    await assertTargetScope()
    await shot('destination-app')
    assertCounters()
    assert.equal(fixture.counters.authorizations, 1)
    assert.equal(fixture.counters.exchanges, 1)
    assert.equal(fixture.counters.sourceHandoffs, scenario === 'tenant-switch-handoff-outage' ? 2 : 1)
    assert.equal(fixture.counters.sourceRedemptions, 1)
    assert.equal(fixture.counters.targetHandoffs, 1)
    assert.equal(fixture.counters.targetRedemptions, 1)
    assert.equal(fixture.counters.prematureTargetHandoffs, 0)
    await page.reload()
    await page.locator('.admin-shell').waitFor()
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    assert.equal(await teamButton.getAttribute('title'), `Team: ${TARGET.label}`)
    await assertSource()
    await assertTargetScope()
    assertCounters()
    assert.equal(fixture.counters.targetRedemptions, 1)
    await shot('destination-reload')
  } catch (error) {
    failed = true
    await shot('failure').catch(() => undefined)
    throw error
  } finally {
    // Deliberately omit addresses with queries/fragments, bodies, headers,
    // browser storage and bearer/cookie/proof values from durable evidence.
    await writeFile(resolve(output, `${scenario}-${before ? 'before' : 'after'}-${width}.json`), JSON.stringify({
      scenario, width, before, passed: !failed, documents, counters: fixture.counters, screenshots,
      pendingResources: [...pending.values()], failedResources,
    }, null, 2))
    fixture.close()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}
