import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser, openViewportContext } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { createReadCacheFixtures, ids } from '../read-cache/fixtures.mjs'

// Existing dev-only flag aliases workspace sources; no production bundle is built.
// Its other effects select an unused fixture prebundle/build entry, not application behavior.
process.env.NESSIE_AGENT_EMAIL_E2E_FIXTURE = '1'
const output = resolve(process.env.NESSIE_AUDIT_EVIDENCE_DIR
  ?? resolve(homedir(), '.nessie', 'testing', 'admin-audit-20261014'), 'team-directory')
const uuid = (n) => `11111111-1111-4111-8111-${String(n).padStart(12, '0')}`
const emptyTeam = uuid(211)
const otherTeam = uuid(212)
const otherOrg = uuid(213)
const otherUser = uuid(214)
const otherSlot = '0123456789abcdef'
const timestamp = '2026-10-14T00:00:00.000Z'
const fixture = () => {
  const base = createReadCacheFixtures()
  let account = 0
  let selectedTeam = ids.team
  let deny = true
  const switches = []
  const teams = [{ organizationId: ids.org, organizationName: 'Primary organisation',
    teamId: ids.team, teamName: 'Original team' },
  { organizationId: ids.org, organizationName: 'Primary organisation',
    teamId: emptyTeam, teamName: 'Named empty team' }]
  const alternate = [{ organizationId: otherOrg, organizationName: 'Other organisation',
    teamId: otherTeam, teamName: 'Other account team' }]
  const me = (choice = account) => ({
    auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
    context: { bootstrapMode: false, organizationId: choice ? otherOrg : ids.org,
      projectId: choice ? uuid(215) : ids.project, teamId: choice ? otherTeam : selectedTeam },
    session: { issuedAt: timestamp, sessionId: choice ? uuid(216) : uuid(217) },
    user: { id: choice ? otherUser : ids.user, displayName: choice ? 'Other reader' : 'Original reader',
      email: choice ? 'other@example.test' : 'original@example.test', roleIds: ['owner'], superAdmin: false },
    memberships: [{ organizationId: choice ? otherOrg : ids.org, role: 'owner', projects: [] }],
    selectableTeams: choice ? alternate : teams,
  })
  const summary = (choice) => ({ ...me(choice), slot: choice ? otherSlot : null })
  const respond = async (route) => {
    const path = new URL(route.request().url()).pathname
    const json = (data) => route.fulfill({ json: { data } })
    if (path === '/api/auth/me' || path === '/api/auth/me/preferences') return json(me())
    if (path === '/api/auth/accounts') return json({ accounts: [summary(0), summary(1)] })
    if (path === '/api/auth/refresh') {
      account = route.request().headers()['x-nessie-account-slot'] === otherSlot ? 1 : 0
      return json({ me: me(), token: `team-directory-account-${account}`, slot: account ? otherSlot : null })
    }
    if (path === '/api/auth/switch-context') {
      const input = route.request().postDataJSON()
      switches.push(input)
      assert.deepEqual(input, { organizationId: ids.org, teamId: emptyTeam })
      if (deny) return route.fulfill({ status: 403,
        json: { error: { code: 'TEAM_NOT_AVAILABLE', message: 'Target team admission denied' } } })
      selectedTeam = emptyTeam
      return json({ me: me(), token: 'team-directory-empty-team', slot: null })
    }
    if (path === '/api/projects' || path === '/api/projects/directory' || path === '/api/teams'
      || path === '/api/channels' || path === '/api/favorites' || path === '/api/agents') return json([])
    if (path === '/api/users') return json([{ ...me().user, role: 'owner', createdAt: timestamp,
      updatedAt: timestamp, channelIds: [] }])
    return base.respond(route)
  }
  return { respond, switches, admit: () => { deny = false } }
}
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  await mkdir(output, { recursive: true })
  for (const name of ['desktop', 'phone']) {
    const server = fixture()
    const context = await openViewportContext(browser, { name, route: server.respond, token: 'team-directory-fixture' })
    const { page, errors } = await context.newPage()
    const shot = async (suffix) => {
      await page.waitForFunction(() => document.getAnimations().every((animation) =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      await page.screenshot({ path: resolve(output, `${name}-${suffix}.png`) })
    }
    await page.routeWebSocket('**/api/activity*', (ws) => ws.onMessage(() => {}))
    try {
      await page.goto(`${ADMIN_URL}/channels`, { waitUntil: 'domcontentloaded' })
      const trigger = page.getByRole('button', { name: 'Switch team', exact: true })
      await trigger.waitFor()
      assert.equal(await trigger.getAttribute('title'), 'Team: Original team')
      await trigger.click()
      const target = page.getByRole('button', { name: 'Named empty team, Primary organisation', exact: true })
      await target.waitFor()
      await shot('directory')
      await target.click()
      await page.getByRole('alert').filter({ hasText: 'Original team' }).waitFor()
      assert.equal(await trigger.getAttribute('title'), 'Team: Original team')
      await shot('denied')
      server.admit()
      await target.click()
      await page.waitForFunction(() => document.querySelector('button[aria-label="Switch team"]')?.title
        === 'Team: Named empty team')
      assert.equal(server.switches.length, 2)
      assert.equal(page.url(), `${ADMIN_URL}/channels`)
      await trigger.click()
      await page.getByRole('button', { name: 'Named empty team, Primary organisation', exact: true }).waitFor()
      await shot('empty-team')
      await page.getByRole('button', {
        name: 'Other account team, Other organisation · other@example.test', exact: true,
      }).click()
      await page.waitForFunction(() => document.querySelector('button[aria-label="Switch team"]')?.title
        === 'Team: Other account team')
      assert.equal(server.switches.length, 2, 'switching to the other account current team needs no extra placement')
      await trigger.click()
      await page.getByRole('button', { name: 'Other account team, Other organisation', exact: true }).waitFor()
      await shot('other-account')
      assert.deepEqual(errors, [])
      console.log(`team-directory: ${name} named zero-project team, denied/retry admission and other-account transition passed`)
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${name}-failure.png`) })
      console.error({ errors, switches: server.switches })
      throw error
    } finally { await context.close() }
  }
} finally { await browser.close(); await stopProcess(admin) }
