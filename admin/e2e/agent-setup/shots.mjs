import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Pictures of Simple and Advanced agent setup, at 1280 and 390 px
 * (docs/plans/2026-10-05-agent-setup-modes.md). It asserts nothing: the
 * fixture suite proper (`run.mjs`) is where behaviour is pinned. This is the
 * walk somebody changing the layout looks at.
 */

const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/agent-setup')
const admin = await startAdmin()
const browser = await launchBrowser()
const problems = []
try {
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [{ height: 900, name: 'desktop', width: 1280 }, { height: 844, name: 'phone', width: 390 }]) {
    const context = await browser.newContext({
      locale: 'en-GB',
      viewport: { height: viewport.height, width: viewport.width },
    })
    // A cold Vite transforms the fixture's whole module graph on first load.
    context.setDefaultNavigationTimeout(180_000)
    const open = async (query) => {
      const page = await context.newPage()
      page.on('pageerror', (error) => problems.push(`${query}: ${error.message}`))
      page.on('console', (message) => {
        if (message.type() === 'error') problems.push(`${query}: ${message.text()}`)
      })
      await page.goto(`${ADMIN_URL}/e2e/agent-setup/index.html?${query}`)
      await page.locator('[data-ready="true"]').waitFor({ timeout: 180_000 })
      return page
    }
    const shoot = async (page, name) => {
      await page.waitForTimeout(400)
      await page.screenshot({ path: resolve(screenshots, `${viewport.name}-${name}.png`) })
      // The page scrolls inside its own body, so the rest of it is a second picture.
      const scrolled = await page.evaluate(() => {
        const body = document.querySelector('.admin-page-body')
        if (!body || body.scrollHeight <= body.clientHeight + 8) return false
        body.scrollTop = body.scrollHeight
        return true
      })
      if (scrolled) {
        await page.waitForTimeout(200)
        await page.screenshot({ path: resolve(screenshots, `${viewport.name}-${name}-end.png`) })
        await page.evaluate(() => { document.querySelector('.admin-page-body').scrollTop = 0 })
      }
      const unanswered = await page.evaluate(() => window.__agentSetupFixture.unanswered)
      if (unanswered.length > 0) problems.push(`${name}: unanswered ${[...new Set(unanswered)].join(', ')}`)
    }
    const settle = (page, testId) => page.getByTestId(testId).first().waitFor({ timeout: 60_000 })

    const simple = await open('scenario=new')
    await settle(simple, 'agent-capability')
    await shoot(simple, 'new-simple')
    await simple.locator('#agent-system-prompt').fill(
      'Answer customers\' questions about delivery times, and hand over to a person when an order has gone missing.',
    )
    await simple.getByTestId('agent-suggest-setup').click()
    await simple.getByTestId('agent-suggest-note').waitFor({ timeout: 20_000 }).catch(async () => {
      const requests = await simple.evaluate(() => window.__agentSetupFixture.designerRequests.length)
      problems.push(`suggest: no closing note (${requests} Designer requests)`)
    })
    await shoot(simple, 'new-simple-suggested')

    const five = await open('scenario=new&levels=five')
    await settle(five, 'agent-capability')
    await shoot(five, 'new-simple-five-levels')

    const none = await open('scenario=new&levels=none')
    await none.locator('#agent-model').waitFor({ timeout: 60_000 })
    await shoot(none, 'new-simple-no-levels')

    const advanced = await open('scenario=new&mode=configure')
    await advanced.locator('#agent-name').waitFor({ timeout: 60_000 })
    await shoot(advanced, 'new-advanced')

    const settings = await open('scenario=settings')
    await settle(settings, 'agent-capability')
    await shoot(settings, 'settings-simple')
    await settings.getByTestId('agent-setup-mode-advanced').click()
    await settings.locator('#agent-model').waitFor({ timeout: 60_000 })
    await shoot(settings, 'settings-advanced')

    const custom = await open('scenario=settings&current=custom')
    await settle(custom, 'agent-capability-custom')
    await shoot(custom, 'settings-simple-custom')

    const installation = await open('scenario=installation')
    await settle(installation, 'installation-model-levels')
    await shoot(installation, 'installation')

    const organisation = await open('scenario=organisation')
    await settle(organisation, 'model-tiers-organization')
    await shoot(organisation, 'organisation-inherits')

    await context.close()
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(problems.length === 0 ? 'no page problems' : `page problems:\n${[...new Set(problems)].join('\n')}`)
