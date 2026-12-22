import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createAdminProxy } from './admin-proxy.mjs'
import { APP, PROVIDER, TARGET, installTeamSwitchFixture } from './team-switch-fixture.mjs'

const requestId = 'a36a2379-1868-4de0-b4af-c90f5284f42b'

// One person has both memberships. The shared entry and the destination
// both start with their previous team's bearer. Each boundary is released
// only after Chromium has had an opportunity to paint its waiting state.
export const runProgramApprovalFlow = async (browser, width, output) => {
  const context = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, locale: 'en-GB' })
  const fixture = await installTeamSwitchFixture({ context, scenario: 'program-approval', proxy: createAdminProxy(context) })
  const violations = []
  await context.exposeBinding('reportWorkspace', (_source, problem) => violations.push(problem))
  await context.addInitScript(() => {
    if (location.pathname === '/login' && new URLSearchParams(location.search).has('code')) {
      sessionStorage.setItem('nessie.tenant-return', 'https://rafiki.nessie.test/rafiki/channels')
    }
    const observer = new MutationObserver(records => {
      if (records.some(record => [...record.addedNodes].some(node => node instanceof Element
        && (node.matches('.admin-shell') || node.querySelector('.admin-shell'))))) void window.reportWorkspace('workspace mounted')
      if (document.querySelector('.entry-stage .team-opening__name')?.textContent === 'KiloMayo') {
        void window.reportWorkspace('previous team shown during handoff')
      }
    })
    observer.observe(document, { subtree: true, childList: true, characterData: true })
  })
  const page = await context.newPage()
  page.setDefaultTimeout(90_000)
  page.on('pageerror', error => violations.push(error.message))
  page.on('request', req => {
    const path = new URL(req.url()).pathname
    if (/^\/api\/v1\/(?:messaging\/(channels|threads|calls)|tasks\/projects)(\/|$)/.test(path)
      || path === '/api/v1/integrations/mcp/agent-access/credentials' || path === '/api/v1/messaging/events/stream') violations.push(path)
  })
  const release = async (name, inspect) => {
    const gate = fixture.gates[name]
    let timer
    try {
      await Promise.race([gate.started.promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Missing boundary: ' + name)), 90_000)
      })])
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
      assert.equal(await page.getByRole('heading', { name: 'KiloMayo', exact: true }).count(), 0, name)
      assert.deepEqual(violations, [], name)
      assert.equal(fixture.decisions.length, 0, name)
      if (inspect) await inspect()
    } finally { clearTimeout(timer); gate.finish.release() }
  }
  try {
    await page.goto(APP + '/settings/security?authorize=' + requestId + '&browser=1', { waitUntil: 'domcontentloaded' })
    await page.getByText('Pick a team to start in. On the next screen you can allow only that team or all your teams.').waitFor()
    await page.getByRole('button', { name: TARGET.label, exact: true }).click()
    await release('targetLookup')
    await page.waitForURL(url => url.origin === PROVIDER)
    await page.getByRole('link', { name: 'Continue' }).click()
    await release('exchange')
    await release('target')
    await release('approval', async () => {
      assert.deepEqual(fixture.programReads, [{ request: requestId, target: true }])
    })
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Authenticator', { exact: true }).waitFor()
    await dialog.getByText(TARGET.label, { exact: false }).first().waitFor()
    assert.deepEqual(violations, [])
    assert.equal(fixture.counters.unrelatedReads + fixture.counters.prematureTargetHandoffs, 0)
    assert.equal(fixture.counters.wrongTeamReads, 0)
    assert.deepEqual(fixture.sourceContentReads, [])
    assert.equal(fixture.counters.exchanges, 1)
    assert.equal(fixture.counters.targetRedemptions, 1)
    await page.locator('.entry-stage').waitFor({ state: 'detached' })
    await page.screenshot({ path: resolve(output, 'program-approval-' + width + '.png') })
    await dialog.getByRole('button', { name: 'Allow', exact: true }).click()
    await page.waitForURL('https://program.test/complete')
    assert.equal(fixture.decisions.length, 1)
    assert.deepEqual(fixture.decisions[0], { target: true, approve: true, allTeams: false, mailboxSelections: [],
      requestId, scopes: ['boards_read'] })
    assert.deepEqual(violations, [])
  } catch (error) {
    console.error({ path: new URL(page.url()).pathname, violations, text: (await page.locator('body').innerText()).slice(0, 600) })
    throw error
  } finally {
    fixture.close()
    await context.unrouteAll({ behavior: 'ignoreErrors' })
    await context.close()
  }
}
