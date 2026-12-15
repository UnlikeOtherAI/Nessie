import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { pressHeaderAction } from '../agent-setup/harness.mjs'

const output = process.env.HELP_HEADER_EVIDENCE_DIR
if (!output) throw new Error('Set HELP_HEADER_EVIDENCE_DIR outside the checkout')
const before = process.env.HELP_HEADER_PHASE === 'before'
const phase = before ? 'before' : 'after'
const agentId = '71000000-0000-4000-8000-000000000005'
const admin = await startAdmin({ reuseExisting: false, env: {
  NESSIE_AGENT_SETUP_E2E_FIXTURE: '1', NESSIE_NEWSLETTER_E2E_FIXTURE: '1',
} })
let browser
const receipts = []
try {
  const html = await (await fetch(ADMIN_URL)).text()
  assert.ok(html.includes('@vite/client'), 'the server uses this worktree source')
  await mkdir(output, { recursive: true })
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, locale: 'en-GB' })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(180_000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const rail = page.locator('[data-testid="help-rail"]:visible:not([hidden] *):not([inert] *)')
    const shot = async name => {
      await page.waitForTimeout(400)
      if (!before && name !== 'failure') {
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
          `${name} fits the ${width}px viewport`)
      }
      await page.screenshot({ path: resolve(output, `${phase}-${name}-${width}.png`) })
    }
    const agent = query => `${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&assistantFixture=1&${query}`
    const selected = async label => {
      const tab = rail.getByRole('tab', { name: label, exact: true, selected: true })
      await tab.waitFor()
      assert.equal(await tab.getAttribute('aria-selected'), 'true')
    }
    try {
      await page.goto(agent('scenario=list'))
      await page.getByRole('row').filter({ hasText: 'Shared Helper' }).click()
      await page.getByTestId('agent-tab-about').waitFor()
      if (before) {
        await page.locator('#agent-designer-assistant-drawer textarea').waitFor()
        await page.locator('#agent-designer-assistant-drawer textarea').fill('Keep my unfinished design request')
        await shot('agent-designer')
        await page.locator('#agent-designer-assistant-drawer button[aria-label^="Close"]').click()
        await shot('agent-closed')
        await pressHeaderAction(page, 'Assistant')
        await rail.waitFor()
        await rail.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep the general assistant draft')
        await shot('agent-assistant')
      } else {
        assert.equal(await page.getByRole('button', { name: 'Open Design Assistant', exact: true }).count(), 0)
        if (await rail.isVisible()) await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
        await pressHeaderAction(page, 'Assistant')
        await selected('Design Assistant')
        const specialist = rail.locator('[id$="-tab-page"]')
        assert.equal(await specialist.getAttribute('data-tone'), 'primary')
        const input = rail.locator('textarea:visible')
        await input.fill('Keep my unfinished design request')
        await shot('agent-designer')
        await rail.getByRole('tab', { name: 'Help', exact: true }).click()
        await selected('Help')
        await rail.getByText('Help with this agent', { exact: true }).waitFor()
        assert.equal(await page.evaluate(() => new URLSearchParams(window.__agentSetupRouter.state.location.search).get('assistant')), 'help')
        await shot('agent-help')
        await rail.getByRole('tab', { name: 'Assistant', exact: true }).click()
        await selected('Assistant')
        assert.equal(await page.evaluate(() => new URLSearchParams(window.__agentSetupRouter.state.location.search).get('assistant')), 'chat')
        await rail.getByRole('textbox', { name: 'Message', exact: true }).fill('Keep the general assistant draft')
        await shot('agent-assistant')
        await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
        await rail.waitFor({ state: 'hidden' })
        await shot('agent-closed')
        await pressHeaderAction(page, 'Assistant')
        await selected('Assistant')
        await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).click()
        assert.equal(await input.inputValue(), 'Keep my unfinished design request')
        await rail.getByRole('tab', { name: 'Assistant', exact: true }).click()
        assert.equal(await rail.getByRole('textbox', { name: 'Message', exact: true }).inputValue(), 'Keep the general assistant draft')
        await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).click()
        await input.fill('Call the agent Launch Scout')
        await rail.getByRole('button', { name: 'Send', exact: true }).click()
        await page.waitForFunction(() => window.__agentSetupFixture.designerRequests.length === 1)
        await rail.getByRole('button', { name: 'Send', exact: true }).waitFor()
        await page.getByRole('heading', { name: 'Launch Scout', exact: true, level: 1 }).waitFor()
        // Hiding the panel and reopening through the header uses the same doorway on both devices.
        await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
        await pressHeaderAction(page, 'Assistant')
        await selected('Design Assistant')
        await page.keyboard.press('Escape')
        await rail.waitFor({ state: 'hidden' })
        await page.evaluate(id => window.__agentSetupRouter.navigate(`/admin/agents/${id}?tab=memories&assistant=page`), agentId)
        await page.getByTestId('agent-tab-memories').waitFor()
        await pressHeaderAction(page, 'Assistant')
        assert.equal(await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).count(), 0)
        await selected('Assistant')
        for (const extra of ['readonly=1', 'instructions=refused']) {
          await page.goto(agent(`scenario=settings&${extra}&at=${encodeURIComponent(`/admin/agents/${agentId}?tab=about`)}`))
          await page.getByTestId('agent-tab-about').waitFor()
          if (!await rail.isVisible()) await pressHeaderAction(page, 'Assistant')
          await rail.waitFor()
          assert.equal(await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).count(), 0)
        }
        for (const response of ['slow', 'no-credits']) {
          await page.goto(agent(`scenario=settings&designer=${response}`))
          await page.getByTestId('agent-tab-about').waitFor()
          if (!await rail.isVisible()) await pressHeaderAction(page, 'Assistant')
          await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).click()
          await rail.locator('textarea:visible').fill('Help me change this agent')
          await rail.getByRole('button', { name: 'Send', exact: true }).click()
          await page.waitForFunction(() => window.__agentSetupFixture.designerRequests.length === 1)
          if (response === 'slow') await rail.getByRole('button', { name: 'Stop', exact: true }).click()
          await rail.getByRole('button', { name: 'Send', exact: true }).waitFor()
          await rail.locator('textarea:visible').fill('I can still write after the interrupted request')
          await rail.getByRole('tab', { name: 'Help', exact: true }).click()
          await rail.getByRole('tab', { name: 'Design Assistant', exact: true }).click()
          assert.equal(await rail.locator('textarea:visible').inputValue(), 'I can still write after the interrupted request')
        }
      }
      const campaign = '/comms/newsletter/campaigns/30000000-0000-4000-8000-000000000001/content'
      await page.goto(`${ADMIN_URL}/e2e/newsletter/index.html?assistantFixture=1&designer=${before ? 1 : 0}&path=${encodeURIComponent(campaign)}`)
      await page.getByText('Subject: Gift boxes are back', { exact: false }).waitFor()
      if (before) {
        await shot('newsletter-designer')
        await page.locator('#agent-designer-assistant-drawer button[aria-label^="Close"]').click()
        await shot('newsletter-closed')
        await pressHeaderAction(page, 'Assistant')
        await rail.waitFor()
        await shot('newsletter-assistant')
      }
      else {
        if (!await rail.isVisible()) await pressHeaderAction(page, 'Assistant')
        await rail.getByRole('tab', { name: 'Newsletter designer', exact: true }).click()
        await selected('Newsletter designer')
        await shot('newsletter-designer')
        const input = rail.locator('textarea:visible')
        await input.fill('Keep my newsletter draft')
        await rail.getByRole('tab', { name: 'Help', exact: true }).click()
        await rail.getByText('Edit this email', { exact: true }).waitFor()
        await shot('newsletter-help')
        await rail.getByRole('tab', { name: 'Assistant', exact: true }).click()
        await shot('newsletter-assistant')
        await rail.getByRole('button', { name: 'Hide help', exact: true }).click()
        await rail.waitFor({ state: 'hidden' })
        await shot('newsletter-closed')
        await pressHeaderAction(page, 'Assistant')
        await selected('Assistant')
        await rail.getByRole('tab', { name: 'Newsletter designer', exact: true }).click()
        await selected('Newsletter designer')
        assert.equal(await input.inputValue(), 'Keep my newsletter draft')
        // The specialist remains inside its Puck and picture providers through the shared rail's portal.
        assert.equal(await page.getByRole('button', { name: 'Open Newsletter designer', exact: true }).count(), 0)
      }
      assert.deepEqual(errors, [])
      receipts.push({ width, phase, result: 'passed', errors })
      console.log(`${phase}: page specialists passed at ${width}px`)
    } catch (error) {
      await shot('failure')
      console.error((await page.locator('body').innerText()).slice(-5000), errors)
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, `${phase}-specialists.json`), JSON.stringify(receipts, null, 2))
} finally { await browser?.close(); await stopProcess(admin) }
