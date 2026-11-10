import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const phase = process.env.AGENT_MEMORY_PHASE ?? 'after'
const evidence = process.env.AGENT_MEMORY_EVIDENCE
assert.ok(evidence, 'Set AGENT_MEMORY_EVIDENCE outside the checkout')
assert.ok(['before', 'after'].includes(phase))
await mkdir(evidence, { recursive: true })
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
let activePage
const agent = '71000000-0000-4000-8000-000000000005'
const profile = `/admin/agents/${agent}`
const documents = `/knowledge-base/agents/${agent}`
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('/@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce', locale: 'en-GB' })
    const page = await context.newPage()
    activePage = page
    page.setDefaultTimeout(45_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const open = async (at, extra = '') => {
      await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&memories=1&levels=none&at=${encodeURIComponent(at)}&${extra}`)
    }
    const shot = async name => {
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({ path: resolve(evidence, `${phase}-${width}-${name}.png`), animations: 'disabled' })
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
    }
    const chooseTab = async name => {
      const tab = page.getByRole('tab', { name, exact: true })
      if (await tab.isVisible()) await tab.click()
      else {
        await page.getByRole('button', { name: 'Agent sections', exact: true }).click()
        await page.getByRole('option', { name, exact: true }).click()
      }
    }
    await open(documents)
    await page.locator('[data-finder-row="72000000-0000-4000-8000-000000000003"]').first().waitFor()
    if (phase === 'after') {
      assert.equal(await page.getByRole('tab', { name: 'Memories', exact: true }).count(), 0)
      assert.deepEqual(await page.evaluate(() => window.__agentMemoryCalls), [])
    }
    await shot('documents')
    await open(`${profile}?tab=documents`)
    await page.getByTestId('agent-tab-documents').waitFor()
    const closeDesigner = page.getByRole('button', { name: 'Close Agent Designer', exact: true })
    if (await closeDesigner.isVisible()) await closeDesigner.click()
    await page.locator('[data-finder-row="72000000-0000-4000-8000-000000000003"]').first().waitFor()
    await shot('instructions')
    await page.locator('[data-finder-row="72000000-0000-4000-8000-000000000003"]').first().scrollIntoViewIfNeeded()
    await shot('instructions-documents')
    if (phase === 'after') {
      // Memories is opened from Advanced.
      await chooseTab('Advanced')
      await page.getByTestId('agent-advanced-memories').click()
      await page.getByTestId('agent-memories').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Open Design Assistant', exact: true }).count(), 0)
      assert.ok((await page.evaluate(() => window.__agentSetupRouter.state.location.search)).includes('tab=memories'))
      await page.evaluate(() => window.__fixtureOpenRoute('/admin/agents'))
      await page.waitForFunction(() => window.__agentSetupRouter.state.location.pathname === '/admin/agents')
      await page.evaluate(() => window.__fixtureHistoryBack())
      await page.getByTestId('agent-tab-memories').waitFor()
    }
    for (const state of ['loaded', 'empty', 'disconnected', 'loading', 'error']) {
      await open(phase === 'before' ? `${documents}?agentView=memories` : `${profile}?tab=memories`, `memoryState=${state}`)
      await page.getByTestId('agent-memories').waitFor()
      const close = page.getByRole('button', { name: 'Close Agent Designer', exact: true })
      if (await close.isVisible()) await close.click()
      if (state === 'loading') await page.getByRole('status').first().waitFor()
      else if (state === 'error') await page.getByRole('alert').waitFor()
      else if (state === 'loaded') await page.getByRole('button', { name: /Confirm delivery dates/ }).waitFor()
      else await page.getByText('Nothing is kept here yet.', { exact: true }).waitFor()
      await shot(`memories-${state}`)
      if (state === 'loaded') {
        await page.getByRole('button', { name: /Confirm delivery dates/ }).click()
        await page.getByTestId('memory-detail').waitFor()
        await shot('memories-detail')
        await page.getByRole('tab', { name: 'Shared with the team', exact: true }).click()
        await page.getByRole('button', { name: /Confirm delivery dates/ }).waitFor()
        await shot('memories-shared')
        if (phase === 'after') {
          await open(`${profile}?tab=memories&memoryScope=shared`)
          await page.reload()
          await page.getByRole('tab', { name: 'Shared with the team', exact: true }).waitFor()
          assert.equal(await page.getByRole('tab', { name: 'Shared with the team', exact: true }).getAttribute('aria-selected'), 'true')
        }
      }
    }
    if (phase === 'after') {
      await open(`${profile}?tab=memories`, 'builtin=1')
      await page.getByTestId('agent-tab-about').waitFor()
      assert.equal(await page.getByTestId('agent-memories').count(), 0)
      assert.deepEqual(await page.evaluate(() => window.__agentMemoryCalls), [])
      await open(`${profile}?tab=memories`, 'readonly=1')
      await page.getByRole('switch', { name: 'Keep memories for this agent', exact: true }).waitFor()
      assert.equal(await page.getByRole('switch', { name: 'Keep memories for this agent', exact: true }).isEnabled(), false)
    }
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Agent memory profile ${phase} proof passed: ${evidence}`)
} catch (error) {
  console.error(server.output())
  if (activePage && !activePage.isClosed()) {
    console.error(await activePage.locator('body').innerText())
    await activePage.screenshot({ path: resolve(evidence, `${phase}-failure.png`) })
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
