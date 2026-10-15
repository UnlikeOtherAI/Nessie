import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const SELF = '10000000-0000-4000-8000-000000000001'
const CONVERSATION = '81000000-0000-4000-8000-000000000001'
const HOLDER = '81000000-0000-4000-8000-000000000002'
const OTHER = '81000000-0000-4000-8000-000000000003'
const ENDPOINT = '81000000-0000-4000-8000-000000000004'
const AGENT = '81000000-0000-4000-8000-000000000005'
const evidenceRoot = resolve(homedir(), '.nessie/testing/admin-audit-20261014/comms-assignee-people')
await mkdir(evidenceRoot, { recursive: true })
const output = await mkdtemp(resolve(evidenceRoot, 'run-'))
console.log(`Evidence: ${output}`)
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>'
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  for (const width of [1280, 390]) for (const mode of ['named', 'null']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    const page = await context.newPage(), errors = [], writes = [], avatarReads = []
    let holder = HOLDER, label = mode === 'null' ? null : 'Žofie Černá 🍵', revision = 7
    const conversation = () => ({ id: CONVERSATION, topic: 'A delivery question', state: 'needs_reply', endpointId: ENDPOINT,
      provider: 'email', customerLabel: 'Customer question', contactId: null, customerSeed: 'customer',
      pictureUrl: null, latestMessage: null, latestDelivery: null, assignedUserId: holder, assignedUserLabel: label,
      latestMessageAt: null, oldestNeedsReplyAt: null, resolutionOutcome: null,
      revision, unreadCount: 0, lifecycle: null,
      automation: { state: 'on', agent: { id: AGENT, name: 'Juno' }, mode: 'auto', detail: null,
        activity: null, canResume: false },
    })
    page.on('pageerror', (error) => errors.push(error.message))
    await context.route('**/api/**', async (route) => {
      const request = route.request(), path = new URL(request.url()).pathname
      if (path === `/api/comms/conversations/${CONVERSATION}` && request.method() === 'PATCH') {
        const body = request.postDataJSON()
        writes.push({ path, body })
        holder = body.assignedUserId; label = holder === SELF ? 'Current viewer' : holder === OTHER ? '李明' : null
        revision++
        return route.fulfill({ json: { data: { revision, assignedUserId: HOLDER,
          assignedUserLabel: 'Copied ACK assignee' } } })
      }
      if (path === '/api/comms/conversations') return route.fulfill({ json: { data: {
        conversations: [conversation()],
      } } })
      if (path === `/api/comms/conversations/${CONVERSATION}`) return route.fulfill({ json: { data: {
        conversation: { ...conversation(), sendFenceRevision: 1,
          permissions: { canRead: true, canNote: true, canClaim: true, canAssign: true,
            canUpdateState: true, canReply: true, canManage: true }, streams: [], contact: null }, messages: [],
      } } })
      if (path === '/api/comms/assignees') return route.fulfill({ json: { data: { assignees: [
        { id: SELF, displayName: 'Current viewer' }, { id: OTHER, displayName: '李明' },
      ] } } })
      if (path.startsWith('/api/users/') && path.endsWith('/avatar')) {
        avatarReads.push(path)
        return route.fulfill({ contentType: 'image/svg+xml', body: svg })
      }
      return route.fulfill({ json: { data: [] } })
    })
    const shot = (suffix) => page.screenshot({ path: resolve(output, `${width}-${mode}-${suffix}.png`),
      fullPage: true, animations: 'disabled' })
    try {
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=comms-assignee-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const row = page.getByRole('region', { name: 'Inbox row' })
      const reader = page.getByRole('region', { name: 'Reader assignee' })
      const initialName = mode === 'null' ? 'Unknown user' : 'Žofie Černá 🍵'
      await reader.getByRole('button', { name: `Assignee: ${initialName}`, exact: true }).waitFor()
      await row.getByTitle(`Assigned to ${initialName}`, { exact: true }).waitFor()
      assert.equal(await row.getByTestId('queue-row-agent').count(), 0)
      assert.equal(await row.getByRole('link').getAttribute('href'), `/comms/conversations/${CONVERSATION}?state=open`)
      if (mode === 'null') {
        assert.equal(await reader.locator('img').count(), 0)
        assert.equal(avatarReads.filter((path) => path.includes(HOLDER)).length, 0)
      } else {
        await reader.locator('img').waitFor()
      }
      await shot('resting')
      if (mode === 'named') {
        const before = avatarReads.filter((path) => path.includes(HOLDER)).length
        label = null
        await page.getByRole('button', { name: 'Refresh admitted assignee', exact: true }).click()
        await reader.getByRole('button', { name: 'Assignee: Unknown user', exact: true }).waitFor()
        await row.getByTitle('Assigned to Unknown user', { exact: true }).waitFor()
        assert.equal(await reader.locator('img').count(), 0)
        assert.equal(await row.locator('img').count(), 0)
        assert.equal(avatarReads.filter((path) => path.includes(HOLDER)).length, before)
        assert(!(await page.locator('body').innerText()).includes('Žofie Černá 🍵'))
        await shot('canonical-null')
      }
      await reader.getByRole('button', { name: 'Assignee: Unknown user', exact: true }).click()
      await page.getByRole('menuitemradio', { name: /^李明/ }).waitFor()
      assert.equal(await page.getByRole('menuitemradio', { name: 'Unknown user', exact: true }).count(), 0)
      assert.equal(await page.getByRole('menuitemradio', { name: 'Unassigned', exact: true })
        .getAttribute('aria-checked'), 'false')
      await page.getByRole('menuitem', { name: /Assign to me/ }).waitFor()
      await shot('picker')
      const assignedId = mode === 'null' ? SELF : OTHER
      const assignedName = mode === 'null' ? 'Current viewer' : '李明'
      await page.getByRole(mode === 'null' ? 'menuitem' : 'menuitemradio', {
        name: mode === 'null' ? /Assign to me/ : /^李明/,
      }).click()
      await reader.getByRole('button', { name: `Assignee: ${assignedName}`, exact: true }).waitFor()
      await row.getByTitle(`Assigned to ${assignedName}`, { exact: true }).waitFor()
      assert.deepEqual(writes, [{ path: `/api/comms/conversations/${CONVERSATION}`,
        body: { assignedUserId: assignedId, expectedRevision: 7 } }])
      assert(!(await page.locator('body').innerText()).includes('Copied ACK assignee'))
      await reader.getByRole('button', { name: `Assignee: ${assignedName}`, exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Unassigned', exact: true }).click()
      await reader.getByRole('button', { name: 'Assignee: Unassigned', exact: true }).waitFor()
      await row.getByTestId('queue-row-agent').getByText('Juno', { exact: true }).waitFor()
      assert.deepEqual(writes[1], { path: `/api/comms/conversations/${CONVERSATION}`,
        body: { assignedUserId: null, expectedRevision: 8 } })
      assert.equal(writes.length, 2)
      assert.equal(await page.getByRole('alert').count(), 0)
      assert.deepEqual(errors, [])
      results.push({ width, mode, writes })
      console.log(`PASS ${width} ${mode}`)
    } catch (error) {
      await shot('failure').catch(() => {})
      throw new Error(`${width} ${mode}: ${error.message}; page errors: ${JSON.stringify(errors)}`, { cause: error })
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} focused Clients assignee cases passed`)
} finally {
  try { await browser?.close() }
  finally { await stopProcess(server) }
}
