import assert from 'node:assert/strict'
import { waitForRetainedRoute } from '../support/retained-route.mjs'
import { assertModelFieldDom } from '../support/model-field-dom.mjs'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const directory = process.env.MODEL_NAV_EVIDENCE_DIR
assert.ok(directory && isAbsolute(directory), 'Set absolute external MODEL_NAV_EVIDENCE_DIR')
const inside = relative(REPO_ROOT, resolve(directory))
assert.ok(isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`), 'Evidence must be external')
const phase = process.env.MODEL_NAV_PHASE ?? 'after'
assert.ok(['before', 'after'].includes(phase))
const cases = [
  { name: 'owned-direct', query: 'levels=none' },
  { name: 'owned-more', query: 'levels=three&current=custom', more: true },
  { name: 'reader-model-only', query: 'levels=none&readonly=1' },
  { name: 'built-in-model-only', query: 'levels=none&builtin=1' },
]
process.env.NESSIE_AGENT_SETUP_E2E_FIXTURE = '1'
process.env.NESSIE_AGENT_STORE_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
let browser
const results = []
try {
  browser = await launchBrowser()
  await mkdir(directory, { recursive: true })
  for (const width of [1280, 390]) {
    for (const scenario of cases) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390,
        locale: 'en-GB', reducedMotion: 'reduce' })
      await context.addInitScript(() => {
        if (location.protocol === 'http:' || location.protocol === 'https:') {
          localStorage.setItem('nessie.theme.choice', 'nebula')
          localStorage.setItem('nessie.theme.applied', 'nebula')
        }
      })
      const errors = []
      context.on('page', page => page.on('pageerror', error => errors.push(String(error))))
      const url = `${ADMIN_URL}/e2e/agent-setup/index.html?navigation=1&unlinked=1&retained=${width === 390 ? '1' : 'split'}&scenario=settings&${scenario.query}`
      await context.route('**/settings/accounts?tab=ai', async route => {
        const destination = new URL(url)
        destination.searchParams.set('at', '/settings/accounts?tab=ai')
        await route.fulfill({ status: 302, headers: { location: destination.href } })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(60_000)
      page.setDefaultNavigationTimeout(180_000)
      const shot = async (target, state) => {
        await target.evaluate(() => document.fonts.ready)
        await target.screenshot({ path: resolve(directory, `${phase}-settings-${width}-${scenario.name}-${state}.png`),
          animations: 'disabled', caret: 'hide' })
      }
      await page.goto(url)
      await page.getByTestId('agent-tab-about').waitFor()
      const sourcePath = await page.evaluate(() => window.__agentSetupRouter.state.location.pathname)
      await shot(page, 'settings')
      if (scenario.more) await page.getByTestId('agent-model-more').locator('summary').click()
      const model = page.getByRole('combobox').first()
      await model.waitFor()
      if (phase === 'after') await assertModelFieldDom(page)
      const selection = await model.inputValue()
      // Only somebody who may change the agent has a name field on About; for
      // anybody else, and for a built-in agent, its name is the page's title.
      const editable = !/readonly=1|builtin=1/u.test(scenario.query)
      const agentName = () => editable
        ? page.locator('#agent-name').inputValue()
        : page.locator('h1').filter({ visible: true }).last().innerText()
      const name = await agentName()
      assert.ok(name.trim().length > 0, 'the agent is named on the page')
      await model.click()
      await page.getByRole('option', { name: 'Link a personal subscription…', exact: true })
        .scrollIntoViewIfNeeded()
      await shot(page, 'model-menu')
      if (process.env.MODEL_NAV_MENU_ONLY === '1') {
        await context.close()
        continue
      }
      const popupPromise = phase === 'before' ? context.waitForEvent('page') : null
      await page.getByRole('option', { name: 'Link a personal subscription…', exact: true }).click()
      const accounts = popupPromise ? await popupPromise : page
      await accounts.getByText('No personal subscriptions linked', { exact: true }).waitFor()
      await shot(accounts, phase === 'before' ? 'accounts-new-tab' : 'accounts-same-tab')
      if (phase === 'before') await accounts.close()
      else {
        assert.equal(context.pages().length, 1)
        await page.evaluate(() => window.__fixtureHistoryBack())
        await waitForRetainedRoute(page, sourcePath)
        await page.getByTestId('agent-tab-about').waitFor()
        if (scenario.more) {
          const more = page.getByTestId('agent-model-more')
          if (!await more.evaluate(element => element.open)) await more.locator('summary').click()
        }
      }
      assert.equal(await agentName(), name)
      assert.equal(await page.getByRole('combobox').first().inputValue(), selection)
      await shot(page, 'returned-settings')
      assert.deepEqual(errors, [])
      results.push({ phase, width, scenario: scenario.name, modelPreserved: true, namePreserved: true })
      console.log(`${phase} settings ${scenario.name} ${width}: account doorway and return passed`)
      await context.close()
    }
  }
  if (process.env.MODEL_NAV_MENU_ONLY !== '1') await writeFile(resolve(directory, `${phase}-settings-results.json`), `${JSON.stringify(results, null, 2)}\n`)
} finally {
  await browser?.close()
  await stopProcess(server)
}
