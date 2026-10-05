import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The App Store's All apps tier, captured so its shared shelf, grid and
 * toolbar can be shown not to have moved
 * (docs/plans/2026-10-05-agent-store/04-ui.md → "Shared with the App Store").
 *
 *   AGENT_STORE_APPS_LABEL=before  node e2e/agent-store/run-apps.mjs
 *   …change the shared pieces…
 *   AGENT_STORE_APPS_LABEL=after   node e2e/agent-store/run-apps.mjs
 *   AGENT_STORE_APPS_COMPARE=before:after node e2e/agent-store/run-apps.mjs
 *
 * A capture is, per viewport and per state, a full-page picture and the
 * catalogue's markup. The comparison holds the markup to exact equality —
 * same elements, same classes, same words — which with one stylesheet is the
 * same pixels; the pictures are there to be looked at, and are compared too.
 * Pure fixture: no API, no database.
 */

const directory = resolve(REPO_ROOT, 'e2e/screenshots/agent-store')
const viewports = [
  { height: 900, name: 'desktop', width: 1280 },
  { height: 844, name: 'phone', width: 390 },
]
const states = ['shelves', 'expanded', 'search', 'installed', 'category']

const file = (label, viewport, state, extension) =>
  resolve(directory, `apps-${label}-${viewport}-${state}.${extension}`)

// React's generated ids depend on how many components asked for one before,
// which a refactor may change without changing anything a person can see.
const normalise = (markup) => markup.replace(/:r[0-9a-z]+:/g, ':id:')

const compare = async (left, right) => {
  const differences = []
  for (const viewport of viewports) {
    for (const state of states) {
      const [before, after] = await Promise.all([
        readFile(file(left, viewport.name, state, 'html'), 'utf8'),
        readFile(file(right, viewport.name, state, 'html'), 'utf8'),
      ])
      if (normalise(before) !== normalise(after)) differences.push(`${viewport.name}/${state}: markup differs`)
      const [beforePicture, afterPicture] = await Promise.all([
        readFile(file(left, viewport.name, state, 'png')),
        readFile(file(right, viewport.name, state, 'png')),
      ])
      if (!beforePicture.equals(afterPicture)) differences.push(`${viewport.name}/${state}: picture differs`)
    }
  }
  assert.deepEqual(differences, [], `Apps changed between "${left}" and "${right}"`)
  const captures = viewports.length * states.length
  console.log(`agent-store apps: "${left}" and "${right}" are identical in ${captures} captures`)
}

const comparison = process.env.AGENT_STORE_APPS_COMPARE?.trim()
if (comparison) {
  const [left, right] = comparison.split(':')
  assert.ok(left && right, 'AGENT_STORE_APPS_COMPARE is "<label>:<label>"')
  await compare(left, right)
  process.exit(0)
}

const label = process.env.AGENT_STORE_APPS_LABEL?.trim()
assert.ok(label, 'Set AGENT_STORE_APPS_LABEL (for example "before") or AGENT_STORE_APPS_COMPARE')

const admin = await startAdmin()
const browser = await launchBrowser()
try {
  await mkdir(directory, { recursive: true })
  for (const viewport of viewports) {
    const context = await browser.newContext({
      locale: 'en-GB',
      reducedMotion: 'reduce',
      viewport: { height: viewport.height, width: viewport.width },
    })
    // A cold Vite transforms the fixture's whole module graph on first load.
    context.setDefaultNavigationTimeout(180_000)
    const page = await context.newPage()
    const capture = async (state) => {
      // Let the last request land and the tab bar finish measuring itself.
      await page.waitForLoadState('networkidle')
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
      await page.screenshot({ fullPage: true, path: file(label, viewport.name, state, 'png') })
      const markup = await page.getByTestId('apps-fixture-root').evaluate((node) => node.outerHTML)
      await writeFile(file(label, viewport.name, state, 'html'), markup)
    }

    await page.goto(`${ADMIN_URL}/e2e/agent-store/index.html?scenario=apps`)
    await page.getByTestId('app-category-section-communication').waitFor({ timeout: 120_000 })
    await capture('shelves')

    await page.getByTestId('app-category-toggle-communication').click()
    await page.getByTestId('app-category-section-communication').getByText('Chatter 14', { exact: true }).waitFor()
    await capture('expanded')

    await page.getByTestId('apps-search-input').fill('forge')
    await page.getByTestId('apps-search-results').waitFor()
    await capture('search')

    await page.getByTestId('apps-search-clear').click()
    await page.getByTestId('app-category-section-communication').waitFor()
    await page.getByTestId('apps-filter').getByRole('radio', { name: /Installed/ }).click()
    await page.getByTestId('app-category-section-installed').waitFor()
    await capture('installed')

    await page.getByTestId('apps-filter').getByRole('radio', { name: /All/ }).click()
    await page.getByTestId('app-category-section-communication').waitFor()
    await page.getByTestId('apps-category-select').selectOption('development')
    await page.getByTestId('app-category-section-development').getByText('Forge 9', { exact: true }).waitFor()
    await capture('category')

    await context.close()
  }
  console.log(`agent-store apps: captured "${label}" into ${directory}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
