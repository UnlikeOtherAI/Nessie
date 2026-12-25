import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { UserAlertRecordSchema } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const ALERT = '85000000-0000-4000-8000-000000000001'
const TARGET = { inviteId: 'invite-cross-org', organizationId: 'inviting-org', teamId: 'inviting-team' }
// `unnamedTeam`: the inviting organisation is known but the team has no name.
const alert = (missing, read = false, unnamedTeam = false) => UserAlertRecordSchema.parse({
  actorAgentId: null, actorDisplayName: null, actorUserId: null, boardSourceId: null,
  callId: null, channelId: null, channelLabel: null, workflowRunId: null,
  createdAt: '2026-10-15T09:00:00Z', id: ALERT, kind: 'team_invitation', knowledgePageId: null,
  messageId: null, projectId: null, rootMessageId: null, taskId: null, threadId: null, triggerId: null,
  readAt: read ? '2026-10-15T09:01:00Z' : null,
  metadata: { ...TARGET, teamName: missing || unnamedTeam ? null : 'Výzkum 🍵',
    orgName: missing ? null : 'Canonical organisation',
    invitedBy: missing || unnamedTeam ? null : '李明', expiresAt: '2030-01-01T00:00:00Z' },
})
alert(false); alert(true); alert(false, false, true)
const evidenceRoot = resolve(homedir(), '.nessie/testing/admin-audit-20261014/invitation-people')
await mkdir(evidenceRoot, { recursive: true })
const output = await mkdtemp(resolve(evidenceRoot, 'run-'))
console.log(`Evidence: ${output}`)
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  const health = await fetch(ADMIN_URL), html = await health.text()
  assert.equal(health.status, 200); assert(html.includes('@vite/client'))
  await writeFile(resolve(output, 'health.json'), JSON.stringify({ status: health.status, viteClient: true }))
  const cases = [1280, 390].flatMap((width) => ['named', 'null', 'refusal', 'unnamed-team']
    .map((mode) => ({ width, mode })))
  for (const { width, mode } of cases) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    let page
    const diagnostics = { pageErrors: [], consoleErrors: [], requestFailures: [] }
    try {
      page = await context.newPage()
      const errors = diagnostics.pageErrors, writes = [], addressReads = [], unexpected = []
      let missing = mode === 'null', read = false, accepted = false
      let listReads = 0
      let refusal = null
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') diagnostics.consoleErrors.push(message.text())
      })
      page.on('requestfailed', (request) => diagnostics.requestFailures.push({
        url: request.url(), error: request.failure()?.errorText,
      }))
      await page.addInitScript(() => {
        const original = window.fetch.bind(window)
        window.fetch = async (input, options) => {
          if (String(input).includes('/api/v1/messaging/events/stream')) return new Response(new ReadableStream({ start(controller) {
            options?.signal?.addEventListener('abort', () => { try { controller.close() } catch { /* already closed */ } })
          } }), { headers: { 'content-type': 'text/event-stream' } })
          return original(input, options)
        }
      })
      await context.route('**/api/**', async (route) => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (request.method() === 'GET' && path === '/api/v1/messaging/alerts') {
          listReads++
          if (refusal) return route.fulfill({ status: refusal,
            json: { error: { code: 'UNAVAILABLE', message: 'Invitation read unavailable' } } })
          return route.fulfill({ json: { data: accepted ? [] : [alert(missing, read, mode === 'unnamed-team')] } })
        }
        if (request.method() === 'GET' && path === '/api/v1/messaging/alerts/summary') {
          return route.fulfill({ json: { data: { unreadCount: read || accepted ? 0 : 1,
            assignedWork: { projects: {}, total: 0 }, knowledge: { projects: {}, total: 0 } } } })
        }
        if (request.method() === 'GET' && path === '/api/hosts/address') {
          addressReads.push(new URL(request.url()).searchParams.get('teamId'))
          return route.fulfill({ json: { data: { url: null } } })
        }
        if (request.method() === 'GET' && path === '/api/auth/me') return route.fulfill({ json: { data: {
          user: { id: '10000000-0000-4000-8000-000000000001', roleIds: ['owner'], superAdmin: false, preferences: {} },
          context: { organizationId: '10000000-0000-4000-8000-000000000001',
            projectId: '10000000-0000-4000-8000-000000000001', teamId: '10000000-0000-4000-8000-000000000001' },
        } } })
        if (request.method() === 'POST' && path === '/api/v1/messaging/alerts/read') {
          writes.push({ path, body: request.postDataJSON() }); read = true
          return route.fulfill({ json: { data: { read: 1, unreadCount: 0 } } })
        }
        if (request.method() === 'POST' && path === `/api/v1/identity/team/invitations/${TARGET.inviteId}/accept`) {
          writes.push({ path, body: request.postDataJSON() }); accepted = true
          return route.fulfill({ json: { data: { ok: true,
            organizationId: TARGET.organizationId, teamId: TARGET.teamId } } })
        }
        unexpected.push(path)
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Unexpected fixture request' } } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=invitation-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const bell = page.locator('button[aria-haspopup="menu"]').first()
      await page.getByRole('button', { name: 'Alerts, 1 unread', exact: true }).waitFor()
      assert.equal(listReads, 0, 'the closed badge only needs the summary')
      await bell.focus()
      await bell.click()
      const menu = page.getByRole('menu', { name: 'Alerts', exact: true })
      await menu.getByRole('button', { name: 'Accept', exact: true }).waitFor()
      assert.equal(listReads, 1, 'focus and opening the menu share the same current page')
      const shot = (suffix) => page.screenshot({ path: resolve(output, `${width}-${mode}-${suffix}.png`),
        fullPage: true, animations: 'disabled' })
      if (mode === 'unnamed-team') {
        // No team name: the row says it is a team in that organisation, never "Team · Acme".
        await menu.getByText('You’re invited to a team in Canonical organisation', { exact: true }).waitFor()
        assert(!(await menu.innerText()).includes('Team ·'))
        await shot('unnamed-team')
        missing = true
        await page.getByRole('button', { name: 'Refresh invitations', exact: true }).evaluate((element) => element.click())
      } else if (mode !== 'null') {
        await menu.getByText(/李明 invited you to Výzkum 🍵 · Canonical organisation/).waitFor()
        await shot('named')
        if (mode === 'refusal') for (const code of [403, 503]) {
          refusal = code
          await page.getByRole('button', { name: 'Refresh invitations', exact: true })
            .evaluate((element) => element.click())
          await menu.getByRole('button', { name: 'Retry', exact: true }).waitFor()
          assert.equal(await menu.getByRole('button', { name: 'Accept', exact: true }).count(), 0)
          assert(!(await menu.innerText()).includes('Výzkum'))
          assert(!(await menu.innerText()).includes('李明'))
          assert.deepEqual(writes, [])
          await shot(`refused-${code}`)
          refusal = null
          await menu.getByRole('button', { name: 'Retry', exact: true }).click()
          await menu.getByText(/李明 invited you to Výzkum 🍵 · Canonical organisation/).waitFor()
          await shot(`recovered-${code}`)
        }
        missing = true
        await page.getByRole('button', { name: 'Refresh invitations', exact: true }).evaluate((element) => element.click())
      }
      await menu.getByText('You’ve been invited to a team', { exact: true }).waitFor()
      assert(!(await menu.innerText()).includes('Výzkum'))
      assert(!(await menu.innerText()).includes('Canonical organisation'))
      assert(!(await menu.innerText()).includes('李明'))
      assert.equal(await menu.getByRole('button', { name: 'Accept', exact: true }).isEnabled(), true)
      await shot('null')
      await menu.getByRole('button', { name: /invited/i }).click()
      await menu.waitFor({ state: 'hidden' })
      await bell.click()
      await menu.getByRole('button', { name: 'Accept', exact: true }).click()
      await page.getByRole('status', { name: 'Current path' }).getByText('/channels', { exact: true }).waitFor()
      const acceptedTarget = await page.getByRole('status', { name: 'Accepted target' }).innerText()
      assert.deepEqual(JSON.parse(acceptedTarget), { organizationId: TARGET.organizationId, teamId: TARGET.teamId })
      assert.deepEqual(writes, [{ path: '/api/v1/messaging/alerts/read', body: { ids: [ALERT] } },
        { path: `/api/v1/identity/team/invitations/${TARGET.inviteId}/accept`,
          body: { organizationId: TARGET.organizationId, teamId: TARGET.teamId } }])
      assert.deepEqual(addressReads, [TARGET.teamId])
      assert.deepEqual(unexpected, []); assert.deepEqual(errors, [])
      results.push({ width, mode, writes, addressReads, acceptedTarget: JSON.parse(acceptedTarget) })
      console.log(`PASS ${width} ${mode}`)
    } catch (error) {
      await writeFile(resolve(output, `${width}-${mode}-failure.json`), JSON.stringify({
        error: String(error), ...diagnostics,
        body: await page?.locator('body').innerText().catch(() => null),
        root: await page?.locator('#root').innerHTML().catch(() => null),
        serverOutput: server.output(),
      }, null, 2))
      await page?.screenshot({ path: resolve(output, `${width}-${mode}-failure.png`), fullPage: true }).catch(() => {})
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} focused invitation cases passed`)
} finally {
  try { await browser?.close() }
  finally { await stopProcess(server) }
}
