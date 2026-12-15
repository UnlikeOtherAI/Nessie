import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'

import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * Appearance › Agent portraits and the agent avatar dialog over mock data
 * (`fixture.tsx`), at 1280 and 390 px, in a light and a dark theme. It checks
 * what a picture cannot: pressing a style is the choice and brings the redraw
 * offer with honest counts; Custom is held until it has words; a reader and a
 * team under the organisation's lock cannot press anything; and the dialog
 * names the team's style and where it is set.
 *
 * Local only (UI suites never run in CI). Pictures go to
 * `PORTRAITS_EVIDENCE_DIR`, or `.artifacts/portrait-style-ui` in the checkout.
 */
const output = process.env.PORTRAITS_EVIDENCE_DIR
  ? resolve(process.env.PORTRAITS_EVIDENCE_DIR)
  : resolve(REPO_ROOT, '.artifacts/portrait-style-ui')

const checked = (page) => page.locator('.portrait-style-choice[aria-checked="true"]')

const SCREENS = [
  { headline: 'Style for Product', name: 'picker-default', query: '' },
  { headline: 'Use the organisation’s style (Retro Helpers) instead', name: 'picker-team-choice',
    query: 'style=woodland-guides&setat=team&org=retro-helpers' },
  { headline: 'Product uses the organisation’s style', name: 'picker-follows-organisation', query: 'org=retro-helpers' },
  { headline: 'Describe your style', name: 'picker-custom', query: 'style=custom&setat=team' },
  {
    act: async (page) => {
      await page.locator('[data-portrait-style="custom"]').click()
      await page.getByText('Describe a style to switch to it. Until then, portraits stay in Friendly Professionals.').waitFor()
      assert.equal(await page.getByTestId('portrait-redraw').count(), 0, 'Custom without words changes nothing')
      await page.getByLabel('Describe your style').fill('Felt puppets with button eyes')
      await page.getByLabel('Describe your style').blur()
      await page.getByTestId('portrait-redraw').waitFor()
    },
    headline: 'Style for Product', name: 'picker-custom-described', query: '',
  },
  {
    act: async (page) => {
      await page.locator('[data-portrait-style="retro-helpers"]').click()
      await page.getByRole('button', { name: 'Redraw 8 portraits' }).waitFor()
      assert.equal(await checked(page).getAttribute('data-portrait-style'), 'retro-helpers')
    },
    headline: 'Style for Product', name: 'picker-changed-redraw-offer', query: '',
  },
  {
    act: async (page) => {
      await page.getByRole('button', { name: 'Redraw 8 portraits' }).click()
      await page.getByText('Redrawing. 8 portraits left').waitFor()
    },
    headline: '8 portraits are not in this style yet.', name: 'redraw-started',
    query: 'style=woodland-guides&setat=team&redraw=3,5,2',
  },
  { headline: '5 portraits are drawn new', name: 'redraw-offer', query: 'style=woodland-guides&setat=team&redraw=3,5,2' },
  { headline: '1 portrait is drawn new and charged to your team.', name: 'redraw-offer-one', query: 'style=woodland-guides&setat=team&redraw=0,1,0' },
  {
    act: async (page) => {
      assert.equal(await page.locator('.portrait-style-choices').evaluate((node) => Boolean(node.closest('[inert]'))),
        true, 'a locked team cannot press a style')
    },
    headline: 'Turn off “Same style for every team” below to let Product choose.', name: 'picker-locked-by-organisation',
    query: 'org=little-nessies&orglock=1',
  },
  {
    act: async (page) => {
      assert.equal(await page.locator('.portrait-style-choices').evaluate((node) => Boolean(node.closest('[inert]'))),
        true, 'a reader cannot press a style')
      assert.equal(await page.getByText('For the whole organisation').count(), 0, 'a reader sees no organisation controls')
    },
    headline: 'Ask Olivia Owner or Adam Admin.', name: 'picker-reader', query: 'viewer=reader&style=woodland-guides&setat=team',
  },
  { headline: 'Ask an owner or admin of your organisation.', name: 'picker-reader-no-contact',
    query: 'viewer=reader&contacts=0&style=enchanted-desk&setat=organization' },
  { headline: 'Style for the organisation', name: 'picker-no-team', query: 'noteam=1&style=little-nessies' },
  { headline: 'The portrait style could not be loaded.', name: 'picker-failed', query: 'state=failed' },
  { headline: '107', name: 'operations-redraw', query: 'page=operations' },
  {
    act: async (page) => {
      await page.getByRole('button', { name: 'Redraw all' }).click()
      await page.getByRole('dialog').getByText('This draws 107 agent portraits').waitFor()
    },
    dialog: true, headline: '107', name: 'operations-redraw-confirm', query: 'page=operations',
  },
  {
    act: async (page) => {
      await page.getByRole('button', { name: 'Edit Fin avatar' }).click()
      await page.getByRole('dialog').getByText('Team style: Woodland Guides').waitFor({ state: 'attached' })
      await page.getByRole('dialog').getByText('Each drawing is charged to your team.').waitFor()
    },
    dialog: true, headline: 'Fin', name: 'dialog-team-style', query: 'page=dialog&style=woodland-guides',
  },
  {
    act: async (page) => {
      await page.getByRole('button', { name: 'Edit Fin avatar' }).click()
      await page.getByRole('dialog').getByText('This is set at the organisation level').waitFor()
    },
    dialog: true, headline: 'Fin', name: 'dialog-locked',
    query: 'page=dialog&style=little-nessies&setat=organization&lock=organization',
  },
]

await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const theme of ['nessie', 'midnight']) {
    for (const width of [1280, 390]) {
      const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
      const page = await context.newPage()
      const errors = []
      page.on('pageerror', (error) => errors.push(String(error)))
      for (const screen of SCREENS) {
        const query = `${screen.query}${screen.query ? '&' : ''}theme=${theme}`
        await page.goto(`${ADMIN_URL}/e2e/agent-portraits/index.html?${query}`, { timeout: 120_000 })
        if (!screen.dialog) {
          await page.locator('main').getByText(screen.headline, { exact: false }).first().waitFor({ timeout: 60_000 })
        }
        await screen.act?.(page)
        await page.waitForLoadState('networkidle')
        await page.waitForTimeout(400)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false,
          `${screen.name}/${width}: the page must not overflow horizontally`)
        await page.screenshot({
          animations: 'disabled',
          fullPage: !screen.dialog,
          path: resolve(output, `${screen.name}-${theme === 'nessie' ? 'light' : 'dark'}-${width}.png`),
        })
      }
      assert.deepEqual(errors, [], `${theme}/${width}: no page errors`)
      await context.close()
    }
  }
  console.log(`Agent portrait pictures written to ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
