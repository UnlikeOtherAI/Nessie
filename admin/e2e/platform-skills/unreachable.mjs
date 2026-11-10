import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { waitForStackSettled } from '../navigation/lib/freeze.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installTransport } from './transport.mjs'

// An agent whose Skills cannot be reached while its own record can. The page
// stays, the Skills tab says what failed and offers Retry, and the other tabs
// keep working. Every step after the first load stays in one session: a reload
// starts an empty read cache and would hide a failure the cache had kept.
const output = resolve(process.env.PLATFORM_SKILLS_SCREENSHOT_DIRECTORY ?? 'e2e/platform-skills/screenshots')
const server = await startAdmin({ reuseExisting: process.env.PLATFORM_SKILLS_REUSE_SERVER === '1' })
const browser = await launchBrowser()
const words = async namespace => JSON.parse(await readFile(resolve(`src/i18n/locales/en-GB/${namespace}.json`), 'utf8'))
try {
  await mkdir(output, { recursive: true })
  const [skills, common, agents, agentPage] = await Promise.all(
    ['platformSkills', 'common', 'agents', 'agentPage'].map(words))
  // What the API answers: "Agent not found" (404), or that access could not be checked (503).
  const failures = [['denied', skills.loadError], ['unavailable', common.forms.accessUnavailable]]
  for (const width of process.env.PLATFORM_SKILLS_VIEWPORTS?.split(',').map(Number) ?? [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
      locale: 'en-GB', reducedMotion: 'reduce' })
    const { state } = await installTransport(context)
    const page = await context.newPage(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(20_000)
    const address = tab => `${ADMIN_URL}/admin/agents/${state.agent.id}?tab=${tab}`
    const tab = name => page.getByTestId(`agent-tab-${name}`)
    const firstSkill = page.getByRole('switch', { exact: true, name: skills.canUseSkill
      .replace('{{name}}', state.agent.name).replace('{{skill}}', 'Browser automation') }).filter({ visible: true }).first()
    const retry = tab('skills').getByRole('button', { name: common.retry, exact: true })
    // The strip keeps a hidden copy of itself to measure against.
    const strip = name => page.locator(`[role="tablist"][aria-label="${agentPage.tabs.ariaLabel}"] [role="tab"]`)
      .filter({ hasText: name, visible: true }).first()
    const standing = async label => {
      assert.equal(await page.getByText(agents.detail.notFound, { exact: true }).count(), 0,
        `${label}: the page does not say the agent is missing`)
      await page.getByText(state.agent.name, { exact: true }).filter({ visible: true }).first().waitFor()
    }
    const shoot = async name => {
      await waitForStackSettled(page)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name)
      await page.screenshot({ path: resolve(output, `skills-${name}-${width}.png`), fullPage: true, animations: 'disabled' })
    }
    try {
      await page.goto(address('skills'), { waitUntil: 'domcontentloaded', timeout: 180_000 })
      await firstSkill.waitFor()
      await shoot('list')
      for (const [failure, sentence] of failures) {
        await page.goto(address('access'), { waitUntil: 'domcontentloaded', timeout: 180_000 })
        await tab('access').waitFor()
        state[failure] = true
        // Skills is a tab of the strip, in view from every surface: the doorway
        // a person takes. Access has no link of its own to it any more.
        await strip(agentPage.tabs.skills).click()
        await retry.waitFor()
        await tab('skills').getByText(sentence, { exact: false }).waitFor()
        await standing(`${failure}: Skills failed`)
        await shoot(failure)
        // Another surface in the same session: Advanced, then its Access row.
        await strip(agentPage.tabs.advanced).click()
        await page.getByTestId('agent-advanced-access').click()
        await tab('access').waitFor()
        await standing(`${failure}: back on Access`)
        if (failure === 'denied') await shoot('denied-other-tab')
        await strip(agentPage.tabs.skills).click()
        await retry.waitFor()
        state[failure] = false
        await retry.click()
        await firstSkill.waitFor()
        await standing(`${failure}: Retry`)
      }
      await shoot('recovered')
      assert.deepEqual(errors, [])
    } catch (error) {
      await page.screenshot({ path: resolve(output, `skills-unreachable-failure-${width}.png`), fullPage: true })
      console.log('Unreachable Skills journey failure', width, page.url(), errors, state.calls.slice(-6),
        [...new Set(state.misses)], await page.locator('body').innerText())
      throw error
    } finally { await context.close() }
  }
  console.log(`Unreachable agent Skills keep the page, say what failed and recover on Retry: ${output}`)
} finally { await browser.close(); await stopProcess(server) }
