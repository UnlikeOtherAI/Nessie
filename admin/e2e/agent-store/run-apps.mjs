import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

import { ADMIN_URL, REPO_ROOT, chromiumPath } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { diffPng } from './png-diff.mjs'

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
 * A capture is, per viewport and per state, a picture and the catalogue's
 * markup. The comparison holds the markup to exact equality — same elements,
 * same classes, same words. The pictures are held to "nothing moved". Two
 * loads of one page still differ on glyph and icon edges — a few hundred
 * pixels, a few levels each, in a different place every run — so a pair passes
 * while fewer than one pixel in five hundred differs at all and fewer than one
 * in forty thousand differs strongly. A line of text one pixel lower changes
 * thousands of pixels by a hundred levels and fails both.
 * The one intended difference is left out of both: the search field's
 * magnifier and cross and the category select's chevron, which now come from
 * the icon library as everything under components/shared must.
 * Pure fixture: no API, no database.
 */

// A baseline is captured from another checkout — the one before the change —
// into this one's directory, so the two sets sit side by side.
const directory = process.env.AGENT_STORE_SHOTS_DIR?.trim()
  || resolve(REPO_ROOT, 'e2e/screenshots/agent-store')
const viewports = [
  { height: 900, name: 'desktop', width: 1280 },
  { height: 844, name: 'phone', width: 390 },
]
const states = ['shelves', 'expanded', 'search', 'installed', 'category']

const file = (label, viewport, state, extension) =>
  resolve(directory, `apps-${label}-${viewport}-${state}.${extension}`)

// React's generated ids depend on how many components asked for one before,
// which a refactor may change without changing anything a person can see.
const normalise = (markup) => markup.replace(/:r[0-9a-z]+:|_r_[0-9a-z]+_/g, ':id:')

// What two loads of the same page can differ by without anything having moved.
const MAX_DIFFERING_SHARE = 1 / 500
const MAX_STRONG_SHARE = 1 / 40_000

const compare = async (left, right) => {
  const differences = []
  let noise = 0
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
      const picture = diffPng(beforePicture, afterPicture)
      if (!picture.sameSize) differences.push(`${viewport.name}/${state}: the pictures are different sizes`)
      else if (
        picture.differing > picture.total * MAX_DIFFERING_SHARE
        || picture.strong > picture.total * MAX_STRONG_SHARE
      ) {
        differences.push(
          `${viewport.name}/${state}: ${picture.differing} pixels differ, ${picture.strong} strongly,`
            + ` by up to ${picture.largest} levels`,
        )
      }
      noise = Math.max(noise, picture.differing)
    }
  }
  assert.deepEqual(differences, [], `Apps changed between "${left}" and "${right}"`)
  const captures = viewports.length * states.length
  console.log(
    `agent-store apps: "${left}" and "${right}" match in ${captures} captures`
      + ` (identical markup; at most ${noise} anti-aliased pixels apart)`,
  )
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
// Software raster with no sub-pixel text: the steadiest picture a browser gives.
const executablePath = chromiumPath()
const browser = withShellBoot(await chromium.launch({
  ...(executablePath ? { executablePath } : {}),
  args: ['--disable-gpu', '--disable-lcd-text', '--font-render-hinting=none', '--force-color-profile=srgb'],
  headless: true,
}))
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
      // Let the last request land, the fonts arrive and the tab bar finish
      // measuring itself, with the pointer over nothing.
      await page.waitForLoadState('networkidle')
      await page.mouse.move(1, 1)
      await page.evaluate(async () => {
        await document.fonts.ready
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      })
      // The toolbar's three marks moved to the icon library with the shared
      // toolbar — the one intended change — so the bar is masked in the picture
      // and its marks are left out of the markup. Everything else is compared.
      const picture = { fullPage: true, mask: [page.getByTestId('apps-toolbar')] }
      // A frame is kept once the one after it is the same picture: the first
      // frame of a cold page can still be mid-raster, a level or two off on a
      // glyph's edge, and two captures of that would differ with nothing moved.
      let frame = await page.screenshot(picture)
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await page.waitForTimeout(200)
        const next = await page.screenshot(picture)
        const settled = next.equals(frame)
        frame = next
        if (settled) break
      }
      await writeFile(file(label, viewport.name, state, 'png'), frame)
      const markup = await page.getByTestId('apps-fixture-root').evaluate((node) => {
        const copy = node.cloneNode(true)
        for (const mark of copy.querySelectorAll('[data-testid="apps-toolbar"] svg')) {
          // The mark, and the box the library draws it in.
          const holder = mark.parentElement
          if (holder && holder.tagName === 'SPAN' && holder.childElementCount === 1) holder.remove()
          else mark.remove()
        }
        return copy.outerHTML
      })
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
