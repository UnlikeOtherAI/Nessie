import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { AgentCardPresenterSchema } from '@nessie/schemas'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const CARD = '75000000-0000-4000-8000-000000000001'
const AGENT = '75000000-0000-4000-8000-000000000002'
const MESSAGE = '75000000-0000-4000-8000-000000000003'
const THREAD = '75000000-0000-4000-8000-000000000004'
const USER = '10000000-0000-4000-8000-000000000001'
const at = '2026-10-15T00:00:00Z'
const resolution = (name) => ({ actionKey: 'approve', actionLabel: 'Approved', byUserId: USER,
  byName: name, at, values: {}, secrets: {} })
const base = { cardId: CARD, messageId: MESSAGE, threadId: THREAD, agentId: AGENT,
  agentName: 'Research assistant', title: 'Review the research plan', service: null, status: 'open',
  action: 'none', expiresAt: null, waitingFor: [], resolution: null, chatAnswer: null, browserLogin: null,
  blocks: [{ type: 'text', markdown: 'Confirm the next step for this research.' }], actions: [
    { key: 'approve', label: 'Approve', style: 'primary', submits: true },
    { key: 'decline', label: 'Decline', style: 'secondary', submits: false },
  ] }
const cases = [
  ['waiting-named', { waitingFor: ['Žofie Černá 🍵', '李明'] }, 'Waiting for Žofie Černá 🍵, 李明'],
  ['waiting-unresolved', {}, 'Waiting for an answer'],
  ['actionable-unresolved', { action: 'respond' }, null],
  ['resolved-named', { status: 'resolved', resolution: resolution('Žofie Černá 🍵') }, 'Approved by Žofie Černá 🍵 · 00:00'],
  ['resolved-null', { status: 'resolved', resolution: resolution(null) }, 'Approved · 00:00'],
  ['chat-named', { status: 'resolved', chatAnswer: { byName: '李明', at } }, '李明 · 00:00'],
  ['chat-null', { status: 'resolved', chatAnswer: { byName: null, at } }, '00:00'],
]
const output = resolve(homedir(), '.nessie/testing/admin-audit-20261014/agent-card-people')
const server = await startAdmin({ reuseExisting: false }), browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  assert((await fetch(ADMIN_URL).then((response) => response.text())).includes('@vite/client'))
  const widths = process.env.CARD_PEOPLE_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]
  const selected = process.env.CARD_PEOPLE_CASES?.split(',')
  for (const width of widths) for (const [name, patch, text] of cases.filter(([name]) => !selected || selected.includes(name))) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', timezoneId: 'UTC', reducedMotion: 'reduce' })
    try {
      let card = AgentCardPresenterSchema.parse({ ...base, ...patch })
      const writes = [], errors = [], page = await context.newPage()
      page.on('pageerror', (error) => { errors.push(error.message); console.error(width, name, error.message) })
      await context.route('**/api/**', async (route) => {
        const path = new URL(route.request().url()).pathname
        if (path === `/api/agent-cards/${CARD}`) return route.fulfill({ json: { data: card } })
        if (path === `/api/agent-cards/${CARD}/respond`) {
          const body = route.request().postDataJSON(); writes.push({ path, body })
          card = AgentCardPresenterSchema.parse({ ...card, action: 'none', status: 'resolved', resolution: resolution(null) })
          return route.fulfill({ json: { data: { cardId: CARD, responseMessageId: MESSAGE, status: 'resolved' } } })
        }
        if (path.endsWith('/avatar')) return route.fulfill({ status: 204 })
        return route.fulfill({ json: { data: [] } })
      })
      await page.goto(`${ADMIN_URL}/e2e/audit-remediation/index.html?mode=agent-card-people`,
        { waitUntil: 'domcontentloaded', timeout: 180_000 })
      const feed = page.getByRole('region', { name: 'channel card', exact: true })
      const reply = page.getByRole('region', { name: 'thread card', exact: true })
      for (const scope of [feed, reply]) {
        await scope.getByText(base.title, { exact: true }).waitFor().catch(async (error) => {
          console.error(width, name, errors, await page.locator('body').innerText())
          await page.screenshot({ path: resolve(output, `${width}-${name}-failure.png`), fullPage: true })
          throw error
        })
        if (text) await scope.locator('.agent-card-footer').getByText(text, { exact: true }).waitFor()
        else assert.equal(await scope.getByRole('button', { name: 'Approve', exact: true }).isEnabled(), true)
        assert.equal((await scope.innerText()).includes('Viewer fixture'), false)
        assert.equal((await scope.innerText()).includes('undefined'), false)
        assert.equal((await scope.innerText()).includes('null'), false)
      }
      if (name === 'actionable-unresolved') {
        await feed.getByRole('button', { name: 'Approve', exact: true }).click()
        for (const scope of [feed, reply]) {
          await scope.locator('.agent-card-footer').getByText('Approved · 00:00', { exact: true }).waitFor()
          assert.equal(await scope.getByRole('button', { name: 'Approve', exact: true }).count(), 0)
        }
        assert.deepEqual(writes, [{ path: `/api/agent-cards/${CARD}/respond`,
          body: { actionKey: 'approve', values: {}, secrets: {} } }])
      } else assert.deepEqual(writes, [])
      assert.equal(card.threadId, THREAD); assert.equal(card.messageId, MESSAGE); assert.equal(card.cardId, CARD)
      if (card.resolution) assert.equal(card.resolution.byUserId, USER)
      await page.waitForFunction(() => document.getAnimations().every((animation) =>
        animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.deepEqual(errors, [])
      await page.screenshot({ path: resolve(output, `${width}-${name}.png`), fullPage: true, animations: 'disabled' })
    } finally { await context.close() }
  }
  console.log(`Agent-card people feed/reply states passed: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
