// A scratch Vite origin renders the three production components with synthetic
// facade responses. The API and worker Postgres suites exercise the actual grants.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import tailwind from '@tailwindcss/vite'
import { launchBrowser } from '../navigation/lib/browser.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const stub = fileURLToPath(new URL('./facades.js', import.meta.url))
const live = fileURLToPath(new URL('./live.js', import.meta.url))
const realtime = ['providers/AuthSessionProvider', 'providers/useTeamContentContext',
  'agents/activity-socket', 'lib/team-content-context']
const fixtures = ['facades/comms/tickets', 'facades/tasks/hooks', 'facades/boards/hooks',
  'facades/comms/hooks', 'facades/projects/hooks', 'navigation/useOpenRoute', '/trigger-config', 'primitives/icons']
const server = await createServer({
  root, configFile: false, esbuild: { jsx: 'automatic' }, logLevel: 'error',
  server: { host: 'localhost', port: 0, hmr: false },
  optimizeDeps: { entries: ['e2e/support-triage/index.html'] },
  plugins: [tailwind(), {
    name: 'support-triage-fixtures', enforce: 'pre',
    resolveId(id) {
      if (realtime.some(name => id.endsWith(name))) return live
      return fixtures.some(name => id.endsWith(name)) ? stub : null
    },
  }],
})
let browser
try {
  await server.listen()
  browser = await launchBrowser()
  if (process.env.NESSIE_TRIAGE_BROWSER_DB === '1') {
    const { checkRevocation } = await import('./realtime.mjs')
    await checkRevocation(browser, server.resolvedUrls.local[0] + 'e2e/support-triage/?live')
  }
  for (const width of [390, 1200]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const open = async state => {
      await page.goto(server.resolvedUrls.local[0] + 'e2e/support-triage/?' + state)
      await page.locator('#support-endpointId').waitFor({ timeout: 25000 })
      assert.deepEqual(errors, [])
    }
    await open('assessed')
    const channel = page.locator('#support-endpointId')
    const project = page.locator('#support-projectId')
    const board = page.locator('#support-boardId')
    assert.equal(await channel.locator('option').count(), 2)
    await channel.selectOption('email')
    assert.ok(await board.isDisabled())
    await project.selectOption('billing')
    assert.equal(await board.locator('option').count(), 3)
    await board.selectOption('bugs')
    assert.deepEqual(await page.locator('form').evaluate(node => JSON.parse(node.dataset.values)),
      { endpointId: 'email', projectId: 'billing', boardId: 'bugs' })
    await project.selectOption('empty')
    assert.ok(await board.isDisabled())
    assert.equal(await board.inputValue(), '')
    assert.match(await page.locator('form').innerText(), /no native boards/)
    const chip = page.locator('#inbox')
    const sources = page.locator('#sources')
    assert.match(await chip.innerText(), /Assessed · In progress/)
    await chip.getByRole('button').click()
    assert.equal(await page.getAttribute('body', 'data-open'), '/projects/billing/board?task=one')
    assert.equal(await sources.getByRole('button').count(), 2)
    assert.match(await sources.innerText(), /In progress/)
    assert.match(await sources.innerText(), /cannot open 1/)
    await sources.getByRole('button').last().click()
    assert.equal(await page.getAttribute('body', 'data-open'), '/comms/conversations/two')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    for (const [state, label] of [['pending', 'Awaiting triage'], ['needs_info', 'Needs information'],
      ['closed', 'Dismissed']]) {
      await open(state)
      assert.ok((await chip.innerText()).includes(label + ' · Inbox'))
    }
    // A failed revalidation can leave stale data in the query cache.
    await open('revoked')
    assert.equal(await sources.innerText(), '')
    assert.equal(await chip.innerText(), '')
    await open('restricted')
    assert.equal(await sources.getByRole('button').count(), 0)
    assert.match(await sources.innerText(), /cannot open 3/)
    assert.doesNotMatch(await sources.innerText(), /Email|Chat/)
    assert.doesNotMatch(await chip.innerText(), /Assessed|Export|In progress/)
    await open('dismissed')
    assert.equal(await chip.innerText(), '')
    assert.ok(await channel.isDisabled())
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Support form, Inbox signal and ticket sources passed at ' + width + 'px')
  }
} finally {
  await browser?.close()
  await server.close()
}
