import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const MESSAGE = '84000000-0000-4000-8000-000000000001'
const evidenceRoot = resolve(homedir(), '.nessie/testing/admin-audit-20261014/announcement-confirmation-people')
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
  const modes = process.env.ANNOUNCEMENT_REFUSAL_ONLY === '1' ? ['refusal'] : ['named', 'null']
  for (const width of [1280, 390]) for (const mode of modes) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB',
      timezoneId: 'UTC', reducedMotion: 'reduce' })
    let page
    try {
      page = await context.newPage()
      const writes = [], statusReads = [], errors = [], unexpected = []
      let unavailable = mode === 'null', reminderPending = false
      let refusal = null
      const own = { eligible: true, seen: false, acknowledged: false }
      const person = (id, name) => ({ id, displayName: unavailable ? null : name, seenAt: null,
        acknowledgedAt: null, reminderSent: false, reminderPending: false, reminderError: null })
      const status = () => ({ canRemind: true,
        acknowledged: [{ ...person('subject-a', 'Žofie Černá 🍵'), acknowledgedAt: '2026-10-15T09:00:00Z' }],
        seen: [{ ...person('subject-b', '李明'), seenAt: '2026-10-15T09:01:00Z', reminderSent: true }],
        unseen: [{ ...person('subject-c', 'Local name'), reminderPending }],
      })
      page.on('pageerror', (error) => errors.push(error.message))
      await context.route('**/api/**', async (route) => {
        const request = route.request(), path = new URL(request.url()).pathname
        if (request.method() === 'GET' && path === `/api/v1/messaging/messages/${MESSAGE}/confirmation`) {
          return route.fulfill({ json: { data: own } })
        }
        if (request.method() === 'GET' && path === `/api/v1/messaging/messages/${MESSAGE}/confirmation-status`) {
          if (refusal) return route.fulfill({ status: refusal,
            json: { error: { code: 'UNAVAILABLE', message: 'Confirmation read unavailable' } } })
          const data = status(); statusReads.push(data)
          return route.fulfill({ json: { data } })
        }
        if (request.method() === 'POST') {
          writes.push({ path, body: request.postDataJSON() })
          if (path === `/api/v1/messaging/messages/${MESSAGE}/seen`) own.seen = true
          else if (path === `/api/v1/messaging/messages/${MESSAGE}/acknowledge`) { own.seen = true; own.acknowledged = true }
          else if (path === `/api/v1/messaging/messages/${MESSAGE}/remind-unconfirmed`) {
            reminderPending = true; return route.fulfill({ json: { data: { queued: 1 } } })
          } else unexpected.push(path)
          return route.fulfill({ json: { data: {} } })
        }
        unexpected.push(path)
        return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Unexpected fixture request' } } })
      })
      const shot = (suffix) => page.screenshot({ path: resolve(output, `${width}-${mode}-${suffix}.png`),
        fullPage: true, animations: 'disabled' })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=announcement-confirmation-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await page.getByRole('button', { name: 'Acknowledge', exact: true }).waitFor()
      await page.getByRole('button', { name: 'View confirmations', exact: true }).click()
      const panel = page.getByRole('region', { name: 'Confirmation status' })
      await panel.getByRole('heading', { name: 'Not seen (1)', exact: true }).waitFor()
      assert.deepEqual(await panel.locator('h4').allTextContents(),
        ['Acknowledged (1)', 'Seen, awaiting confirmation (1)', 'Not seen (1)'])
      assert.equal(await panel.locator('li').count(), 3)
      if (mode !== 'null') {
        await panel.getByText('Žofie Černá 🍵', { exact: true }).waitFor()
      } else assert((await panel.locator('li').allTextContents()).every((name) => name.includes('Unknown user')))
      await shot('status')
      const initialIds = ['acknowledged', 'seen', 'unseen'].map((group) => statusReads[0][group].map((entry) => entry.id))
      if (mode !== 'null') {
        if (mode === 'refusal') for (const code of [403, 503]) {
          refusal = code
          await page.getByRole('button', { name: 'Refresh confirmation names', exact: true }).click()
          await panel.getByRole('button', { name: 'Retry', exact: true }).waitFor()
          assert.equal(await panel.locator('li, h4').count(), 0)
          assert.equal(await panel.getByRole('button', { name: 'Remind unconfirmed', exact: true }).count(), 0)
          assert(!(await panel.innerText()).includes('Žofie Černá 🍵'))
          assert(!(await panel.innerText()).includes('李明'))
          assert.equal(writes.filter((entry) => entry.path.endsWith('/remind-unconfirmed')).length, 0)
          assert.equal(await page.getByRole('button', { name: 'Acknowledge', exact: true }).isEnabled(), true)
          await shot(`refused-${code}`)
          refusal = null
          await panel.getByRole('button', { name: 'Retry', exact: true }).click()
          await panel.getByText('Žofie Černá 🍵', { exact: true }).waitFor()
          await shot(`recovered-${code}`)
        }
        unavailable = true
        await page.getByRole('button', { name: 'Refresh confirmation names', exact: true }).click()
        await panel.getByText('Unknown user', { exact: true }).first().waitFor()
        assert((await panel.locator('li').allTextContents()).every((name) => name.includes('Unknown user')))
        assert(!(await panel.innerText()).includes('Žofie Černá 🍵'))
        assert(!(await panel.innerText()).includes('李明'))
        await shot('canonical-null')
      }
      await panel.getByRole('button', { name: 'Remind unconfirmed', exact: true }).click()
      await panel.getByRole('status').getByText('Reminders queued for eligible people.', { exact: true }).waitFor()
      await panel.getByRole('button', { name: 'Remind unconfirmed', exact: true }).waitFor({ state: 'hidden' })
      assert.deepEqual(await panel.locator('h4').allTextContents(),
        ['Acknowledged (1)', 'Seen, awaiting confirmation (1)', 'Not seen (1)'])
      assert.deepEqual(['acknowledged', 'seen', 'unseen'].map((group) => statusReads.at(-1)[group]
        .map((entry) => entry.id)), initialIds)
      await page.getByRole('button', { name: 'Acknowledge', exact: true }).click()
      await page.getByRole('button', { name: 'Acknowledged', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Acknowledged', exact: true }).isDisabled(), true)
      assert.equal(writes.filter((entry) => entry.path.endsWith('/seen')).length, 1)
      assert.equal(writes.filter((entry) => entry.path.endsWith('/acknowledge')).length, 1)
      assert.equal(writes.filter((entry) => entry.path.endsWith('/remind-unconfirmed')).length, 1)
      assert(writes.every((entry) => Object.keys(entry.body).length === 0))
      await shot('reminded')
      assert.deepEqual(unexpected, []); assert.deepEqual(errors, [])
      assert.equal(await page.getByRole('alert').count(), 0)
      results.push({ width, mode, initialIds, writes, statusReadCount: statusReads.length })
      console.log(`PASS ${width} ${mode}`)
    } catch (error) {
      await page?.screenshot({ path: resolve(output, `${width}-${mode}-failure.png`), fullPage: true }).catch(() => {})
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, 'results.json'), JSON.stringify(results, null, 2))
  console.log(`${results.length} focused announcement confirmation cases passed`)
} finally {
  try { await browser?.close() }
  finally { await stopProcess(server) }
}
