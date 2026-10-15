import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const SELF = '10000000-0000-4000-8000-000000000001'
const PEER = '77000000-0000-4000-8000-000000000001'
const AGENT = '77000000-0000-4000-8000-000000000002'
const DM = '77000000-0000-4000-8000-000000000004'
const GROUP = '77000000-0000-4000-8000-000000000005'
const at = '2026-10-15T00:00:00Z'
const room = (id, label, extra = {}) => ({ id, label, type: 'dm', visibility: 'private', organizationId: SELF,
  projectId: SELF, projectName: 'Product project', teamId: SELF, teamName: 'Team', defaultThreadId: SELF,
  viewerCanManage: true, viewerCanManageAgents: false, viewerIsMember: true, unreadCount: 2,
  lastMessageAt: at, createdAt: at, updatedAt: at, ...extra })
const reads = (missing) => [
  room(DM, missing ? 'Direct Message' : 'Žofie Černá 🍵', { dmUserId: PEER, directMessageParticipants: [
    { userId: SELF, displayName: 'Server self', avatarAvailable: false },
    { userId: PEER, displayName: missing ? null : 'Žofie Černá 🍵', avatarAvailable: !missing }] }),
  room(GROUP, missing ? 'Group' : 'Žofie Černá 🍵, 李明', { isGroupDm: true, directMessageParticipants: [
    { userId: PEER, displayName: missing ? null : 'Žofie Černá 🍵', avatarAvailable: !missing }] }),
]
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="teal"/></svg>'
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/dm-people')
// Existing development-only source aliases admit the newly reviewed schema without a compiler job.
process.env.NESSIE_AGENT_EMAIL_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const modes = process.env.DM_PEOPLE_MODES?.split(',') ?? ['people', 'ack']
  for (const width of [1280, 390]) for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    let release
    try {
      const page = await context.newPage(), errors = [], stale = [], writes = [], avatars = []
      let missing = false, posted = false
      const released = new Promise((done) => { release = done })
      page.on('pageerror', (error) => { errors.push(error.message); console.error(error.message) })
      context.on('request', (request) => {
        if (request.url().includes('stale-dm.example') || request.url().includes('77000000-0000-4000-8000-000000000099')) stale.push(request.url())
      })
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === '/api/channels') {
          if (mode === 'ack' && posted) await released
          return route.fulfill({ json: { data: mode === 'ack' && !posted ? [] : reads(missing) } })
        }
        if (path === '/api/channels/conversations') {
          posted = true; writes.push(route.request().postDataJSON())
          return route.fulfill({ json: { data: room(DM, 'Direct Message', { dmUserId: PEER }) } })
        }
        if (path === `/api/users/${PEER}/avatar`) {
          avatars.push(path); return route.fulfill({ contentType: 'image/svg+xml', body: svg })
        }
        if (path.endsWith('/avatar')) return route.fulfill({ status: 204 })
        return route.fulfill({ json: { data: [] } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=dm-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const labels = page.getByLabel('Channel labels')
      if (process.env.DM_PEOPLE_DRAWER_ONLY === '1') {
        await labels.getByText('Žofie Černá 🍵 | Žofie Černá 🍵, 李明', { exact: true }).waitFor()
        missing = true
        await page.getByRole('button', { name: 'Refresh canonical people', exact: true }).click()
        await labels.getByText('Direct Message | Group', { exact: true }).waitFor()
        await page.getByRole('button', { name: 'Open PA participant', exact: true }).click()
        const drawer = page.getByRole('dialog')
        await drawer.getByRole('heading', { name: 'Personal Assistant', exact: true }).waitFor()
        assert.equal((await drawer.innerText()).includes('Stale agent owner'), false)
        await page.screenshot({ path: resolve(output, `${width}-pa-null-drawer.png`), fullPage: true, animations: 'disabled' })
        await drawer.getByRole('button', { name: 'Close', exact: true }).click()
        await drawer.waitFor({ state: 'hidden' })
        assert.deepEqual(errors, []); assert.deepEqual(stale, [])
        continue
      }
      if (mode === 'ack') {
        await page.getByRole('button', { name: 'Open conversation', exact: true }).click()
        await labels.getByText('Direct Message', { exact: true }).waitFor()
        assert.equal(await page.locator('[data-menu-item="row"][data-menu-label="Unknown user"] img').count(), 0)
        assert.equal(avatars.length, 0, 'Unprojected bound ACK must not ask for a portrait')
        await page.locator('[data-menu-item="row"][data-menu-label="Unknown user"]').last()
          .locator('[data-menu-part="star"]').click()
        assert.equal(await page.getByLabel('Last action').innerText(), `star:channel:${DM}`)
        assert.deepEqual(writes, [{ agentIds: [], userIds: [PEER] }])
        await page.screenshot({ path: resolve(output, `${width}-ack-neutral.png`), fullPage: true, animations: 'disabled' })
        release()
      }
      await labels.getByText('Žofie Černá 🍵 | Žofie Černá 🍵, 李明', { exact: true }).waitFor()
      const peerRow = page.locator('[data-menu-item="row"][data-menu-label="Žofie Černá 🍵"]').first()
      await peerRow.locator('img').waitFor()
      await peerRow.locator('[data-menu-part="link"]').click()
      assert.equal(await page.getByLabel('Last action').innerText(), `dm:${PEER}`)
      assert.equal(await peerRow.getAttribute('data-menu-state'), 'current')
      assert.equal(await peerRow.locator('[data-menu-part="unread"]').innerText(), '2')
      assert.equal((await page.locator('body').innerText()).includes('Current self'), true)
      assert.equal((await page.locator('body').innerText()).includes('Stale directory'), false)
      assert.equal((await page.locator('body').innerText()).includes('Stale agent owner'), false)
      await page.screenshot({ path: resolve(output, `${width}-${mode}-named.png`), fullPage: true, animations: 'disabled' })
      if (mode === 'people') {
        missing = true
        const priorReads = avatars.length
        await page.getByRole('button', { name: 'Refresh canonical people', exact: true }).click()
        await labels.getByText('Direct Message | Group', { exact: true }).waitFor()
        const neutral = page.locator('[data-menu-item="row"][data-menu-label="Unknown user"]').first()
        assert.equal(await neutral.locator('img').count(), 0)
        assert.equal(await neutral.getAttribute('data-menu-state'), 'current')
        assert.equal(avatars.length, priorReads)
        await page.getByRole('region', { name: 'Personal Assistant feed' }).getByText('Personal Assistant', { exact: true }).waitFor()
        const editor = page.locator('[contenteditable="true"]')
        await editor.fill('@')
        await page.getByRole('button', { name: 'Personal Assistant agent', exact: true }).first().click()
        await page.getByRole('button', { name: 'Read mention address', exact: true }).click()
        assert.deepEqual(JSON.parse(await page.getByLabel('Last action').innerText()), [
          { type: 'agent', agentId: AGENT, principalUserId: PEER }])
        assert.equal(await editor.locator('[data-mention-id]').getAttribute('data-mention-id'), AGENT)
        await page.screenshot({ path: resolve(output, `${width}-people-null.png`), fullPage: true, animations: 'disabled' })
      }
      assert.deepEqual(stale, []); assert.deepEqual(errors, [])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    } finally { release?.(); await context.close() }
  }
  console.log(`DM people and PA source journeys passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
