import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const ORG = '10000000-0000-4000-8000-000000000001'
const PROJECT = '10000000-0000-4000-8000-000000000002'
const TASK = '10000000-0000-4000-8000-000000000006'
const PERSON = '20000000-0000-4000-8000-000000000001'
const PEER = '20000000-0000-4000-8000-000000000002'
const SOURCE_PROJECT = '78000000-0000-4000-8000-000000000001'
const SOURCE = '78000000-0000-4000-8000-000000000002'
const at = '2026-10-15T00:00:00Z'
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>'
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/ticket-people')
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const widths = process.env.TICKET_PEOPLE_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]
  const modes = process.env.TICKET_PEOPLE_CASES?.split(',') ?? ['named', 'null', 'former', 'local', 'source-named', 'source-null']
  for (const width of widths) for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    try {
      const page = await context.newPage(), errors = [], writes = []
      page.on('pageerror', (error) => { errors.push(error.message); console.error(width, mode, error.message) })
      const source = { id: SOURCE, projectId: SOURCE_PROJECT, connectionId: ORG, connectionOwnerUserId: PERSON,
        connectionOwnerDisplayName: mode === 'source-null' ? null : '李明', provider: 'linear', name: 'Research source',
        container: {}, containerKey: 'research', healthState: 'active', healthDetail: null, healthReason: null,
        itemCount: 3, lastSyncStartedAt: null, lastSyncCompletedAt: at, lastErrorCode: null,
        pollingIntervalMinutes: 5, syncWindowDays: 30, webhookActive: false, writeMode: 'read_write',
        fields: [], fieldMappings: [], stateMapping: [], identityLinks: [], members: [], states: [] }
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/auth/me') return route.fulfill({ json: { data: {
          auth: { providerType: mode === 'local' ? 'local' : 'uoa', providerId: 'fixture', autoRedirectToSso: false },
          context: { bootstrapMode: false, channelId: null, organizationId: ORG, projectId: PROJECT, teamId: ORG },
          session: { issuedAt: at, sessionId: ORG },
          user: { id: PERSON, displayName: 'Current viewer', email: 'viewer@example.test', roleIds: ['owner'] },
        } } })
        if (path === `/api/projects/${SOURCE_PROJECT}/sources`) return route.fulfill({ json: { data: [source] } })
        if (path === `/api/projects/${SOURCE_PROJECT}/sources/${SOURCE}`) return route.fulfill({ json: { data: source } })
        if (path === `/api/projects/${SOURCE_PROJECT}/sources/${SOURCE}/pause`) {
          writes.push({ path, body: route.request().postDataJSON() }); source.healthState = 'paused'
          return route.fulfill({ json: { data: { ok: true } } })
        }
        if (path.includes('/linear-setup')) return route.fulfill({ json: { data: { configuration: null,
          boards: [], projects: [], states: [], sourceId: SOURCE } } })
        if (path.startsWith('/api/attachments/')) return route.fulfill({ contentType: 'image/svg+xml', body: svg })
        return route.fulfill({ json: { data: [] } })
      })
      if (mode.startsWith('source-')) {
        const missing = mode === 'source-null'
        await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=source-people&person=${missing ? 'null' : 'named'}`,
          { waitUntil: 'domcontentloaded', timeout: 180_000 })
        await page.getByText(`3 items · as ${missing ? 'unknown' : '李明'}`, { exact: true }).waitFor()
        const mappingOwner = page.getByText(`Read & write: moving a card here moves it in Linear, under ${missing ? 'the connection owner' : '李明'}’s account.`,
          { exact: true })
        await mappingOwner.waitFor()
        if (process.env.TICKET_PEOPLE_MAPPING_ONLY === '1') {
          await mappingOwner.scrollIntoViewIfNeeded()
          await page.screenshot({ path: resolve(output, `${width}-${mode}-mapping.png`), fullPage: true, animations: 'disabled' })
          assert.deepEqual(errors, [])
          continue
        }
        const pill = page.getByRole('region', { name: 'Assigned board ticket' })
        assert.equal(await pill.innerText(), missing ? 'Assignee' : '李明')
        await page.screenshot({ path: resolve(output, `${width}-${mode}.png`), fullPage: true, animations: 'disabled' })
        await page.getByRole('button', { name: 'Pause', exact: true }).click()
        await page.getByRole('button', { name: 'Resume', exact: true }).waitFor()
        assert.deepEqual(writes, [{ path: `/api/projects/${SOURCE_PROJECT}/sources/${SOURCE}/pause`, body: {} }])
      } else {
        await page.goto(`${ADMIN_URL}/e2e/task-dialog/index.html?scenario=details&people=${mode}`,
          { waitUntil: 'domcontentloaded', timeout: 180_000 })
        const expected = mode === 'null' ? 'Unknown user' : mode === 'former' ? 'Bývalá Žofie 🍵'
          : mode === 'local' ? 'Stale roster' : 'Žofie Černá 🍵'
        const trigger = page.locator('#task-assignee')
        await trigger.getByText(expected, { exact: true }).waitFor()
        const audience = page.getByText(`Comments post to Linear as ${mode === 'null' ? 'the connection owner' : mode === 'former' ? 'Bývalá Žofie 🍵' : 'Žofie Černá 🍵'}.`,
          { exact: true })
        await audience.waitFor()
        if (process.env.TICKET_PEOPLE_CAPTIONS_ONLY === '1') {
          await audience.scrollIntoViewIfNeeded()
          await page.screenshot({ path: resolve(output, `${width}-${mode}-comments.png`), fullPage: true, animations: 'disabled' })
          assert.deepEqual(errors, [])
          continue
        }
        await trigger.scrollIntoViewIfNeeded()
        await page.screenshot({ path: resolve(output, `${width}-${mode}-dialog.png`), fullPage: true, animations: 'disabled' })
        await trigger.click()
        const picker = page.getByRole('listbox')
        await picker.waitFor()
        await picker.getByRole('button', { name: 'Ondřej Rafaj', exact: true }).waitFor()
        const content = await picker.innerText()
        if (mode === 'former') {
          assert.equal(content.includes('Bývalá Žofie 🍵'), false, 'A former assignee is not added as assignable')
          assert.equal(content.includes('Stale roster'), false)
        } else assert.ok(content.includes(expected), `${width} ${mode}: ${content}`)
        if (mode !== 'local') assert.equal(content.includes('Stale roster'), false)
        await picker.getByRole('button', { name: 'Ondřej Rafaj', exact: true }).click()
        await trigger.getByText('Ondřej Rafaj', { exact: true }).waitFor()
        assert.equal((await trigger.innerText()).includes(expected), false)
        await page.getByRole('button', { name: 'Save changes', exact: true }).click()
        await page.waitForFunction((id) => window.taskDialogCalls.some((call) =>
          call.method === 'POST' && call.path === `/api/tasks/${id}/assign`), TASK)
        const changes = await page.evaluate((id) => window.taskDialogCalls.filter((call) =>
          call.method === 'POST' && call.path === `/api/tasks/${id}/assign`), TASK)
        assert.equal(changes.length, 1)
        assert.equal(changes[0].body.assigneeUserId, PERSON)
        assert.equal(changes[0].body.assigneeAgentId, null)
        assert.notEqual(PERSON, PEER)
      }
      assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    } finally { await context.close() }
  }
  console.log(`Ticket/source people journeys passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
