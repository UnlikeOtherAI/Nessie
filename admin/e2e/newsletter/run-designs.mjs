import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

/**
 * The design store over the newsletter fixture's mocked API at 1280 and
 * 390 px, as a person walks it: New campaign › Designs › the store, a trade's
 * pictures picked, a design opened, its colour schemes and font pairs tried,
 * the phone preview, the design used, and the brand settings every design
 * reads. Each step must change what is drawn — a colour dot that leaves the
 * email as it was fails here — without a page error.
 */
const output = resolve(process.env.NEWSLETTER_SHOTS_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/newsletter-designs'))
const FIXTURE = `${ADMIN_URL}/e2e/newsletter/index.html`
const page = (path, query = '') => `path=${encodeURIComponent(path)}${query ? `&${query}` : ''}`
const HOME = '/comms/newsletter'
const widths = (process.env.NEWSLETTER_WIDTHS ?? '1280,390').split(',').map(Number)

await assertFreshServersAvailable()
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()

/** Every preview frame on screen has drawn, and its pictures have loaded. */
const settle = async (tab) => {
  await tab.waitForFunction(() => [...document.querySelectorAll('iframe[srcdoc]')]
    .every((frame) => frame.contentDocument?.readyState === 'complete'
      && [...frame.contentDocument.images].every((image) => image.complete)), null, { timeout: 60_000 })
  await tab.waitForTimeout(500)
}
const shoot = async (tab, name, options = {}) => {
  await settle(tab)
  await tab.screenshot({ animations: 'disabled', path: resolve(output, name), ...options })
}
/** The email the large preview is showing, as its markup. */
const previewed = (dialog) => dialog.locator('iframe[srcdoc]').first().getAttribute('srcdoc')

try {
  await mkdir(output, { recursive: true })
  for (const width of widths) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB',
      viewport: { height: width === 390 ? 844 : 900, width } })
    const tab = await context.newPage()
    const errors = []
    tab.on('pageerror', (error) => errors.push(error.message))

    await tab.goto(`${FIXTURE}?${page(HOME)}`, { timeout: 300_000 })
    await tab.locator('main').getByRole('button', { exact: true, name: 'New campaign' }).first().click({ timeout: 120_000 })
    const dialog = tab.getByRole('dialog')
    await dialog.getByRole('tab', { exact: true, name: 'Designs' }).click()
    await dialog.getByRole('button', { name: /^Browse \d+ designs$/ }).click()

    // The store: every design drawn with a mix of trades until one is picked.
    const strip = dialog.getByRole('radiogroup', { name: 'Pictures' })
    await strip.waitFor({ timeout: 120_000 })
    const cards = dialog.locator('ul > li > button')
    await cards.first().waitFor({ timeout: 120_000 })
    assert.ok(await cards.count() >= 50, `the store shows ${await cards.count()} designs, fewer than 50`)
    await shoot(tab, `store-${width}.png`)

    await strip.getByRole('radio', { name: 'Food' }).click()
    await tab.waitForFunction(() => [...document.querySelectorAll('iframe[srcdoc]')]
      .some((frame) => frame.getAttribute('srcdoc')?.includes('/newsletter-stock/food/')), null, { timeout: 60_000 })
    await shoot(tab, `store-food-${width}.png`)

    await dialog.getByRole('searchbox', { name: 'Search designs' }).fill('menu')
    await tab.waitForTimeout(300)
    assert.ok(await cards.count() < 50, 'searching did not narrow the designs')
    await shoot(tab, `store-search-${width}.png`)
    await dialog.getByRole('searchbox', { name: 'Search designs' }).fill('')

    // One design, large: its colour schemes down the right, its font pairs above.
    await cards.first().click()
    const colours = dialog.getByRole('radiogroup', { name: 'Colours' })
    await colours.waitFor({ timeout: 60_000 })
    const dots = colours.getByRole('radio')
    assert.ok(await dots.count() >= 6, `a design offers ${await dots.count()} colour schemes, fewer than six`)
    const first = await previewed(dialog)
    assert.ok(first?.includes('/newsletter-stock/food/'), 'the opened design lost the trade that was picked')
    await shoot(tab, `preview-${width}.png`)

    await dots.nth(2).click()
    await tab.waitForFunction((before) => document.querySelector('[role="dialog"] iframe[srcdoc]')
      ?.getAttribute('srcdoc') !== before, first, { timeout: 30_000 })
    assert.equal(await dots.nth(2).getAttribute('aria-checked'), 'true')
    const recoloured = await previewed(dialog)
    await shoot(tab, `preview-colours-${width}.png`)

    const fonts = dialog.getByRole('radiogroup', { name: 'Fonts' }).getByRole('radio')
    assert.ok(await fonts.count() >= 3, `a design offers ${await fonts.count()} font pairs, fewer than three`)
    await fonts.nth(1).click()
    await tab.waitForFunction((before) => document.querySelector('[role="dialog"] iframe[srcdoc]')
      ?.getAttribute('srcdoc') !== before, recoloured, { timeout: 30_000 })
    await shoot(tab, `preview-fonts-${width}.png`)

    const phone = dialog.getByRole('radio', { name: 'Phone' })
    if (await phone.count() > 0) {
      await phone.first().click()
      await shoot(tab, `preview-phone-${width}.png`)
    }

    // Used: back at the dialog that asked, which now names the design.
    await dialog.getByRole('button', { exact: true, name: 'Use this design' }).click()
    await dialog.getByRole('button', { exact: true, name: 'Choose another design' }).waitFor({ timeout: 30_000 })
    await shoot(tab, `chosen-${width}.png`)

    // The brand every design reads: the trade just picked was kept.
    await tab.goto(`${FIXTURE}?${page(`${HOME}?tab=settings`)}`, { timeout: 300_000 })
    const brand = tab.getByRole('heading', { name: 'Your brand' })
    await brand.waitFor({ timeout: 120_000 })
    await brand.scrollIntoViewIfNeeded()
    await shoot(tab, `brand-${width}.png`, { fullPage: true })

    assert.deepEqual(errors, [], `page errors at ${width}px`)
    await context.close()
    console.log(`designs: ${width}px walked`)
  }
} finally {
  await browser.close()
  await stopProcess(admin)
}
console.log(`designs: pictures in ${output}`)
