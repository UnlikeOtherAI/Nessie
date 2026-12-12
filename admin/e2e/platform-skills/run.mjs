import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.PLATFORM_SKILLS_SCREENSHOT_DIRECTORY ?? 'e2e/platform-skills/screenshots')
const server = await startAdmin({ reuseExisting: process.env.PLATFORM_SKILLS_REUSE_SERVER === '1' })
const browser = await launchBrowser()
try {
  await mkdir(output, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ hasTouch: width === 390, locale: 'en-GB', viewport: { height: 900, width } })
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    const base = `${ADMIN_URL}/e2e/platform-skills/index.html`
    for (const [name, query, text] of [
      ['categories', '', 'Product guidance'],
      ['skills', '?folder=product-category', 'Working with Clients'],
      ['bundle', '?folder=browser', 'references'],
      ['empty', '?state=empty', 'Add the first skill'],
      ['denied', '?state=denied', 'Platform superuser access required'],
      ['detail', '?folder=browser&document=browser-guide', 'Start with the page'],
      ['clients', '?folder=clients&document=clients-guide', 'Find the right customer'],
      ['edit', '?folder=browser&document=browser-guide&edit=1', 'Save version'],
      ['history', '?folder=browser&document=browser-guide&history=1', 'Version history'],
    ]) {
      await page.goto(`${base}${query}`)
      await page.getByText(text, { exact: false }).first().waitFor({ timeout: 60_000 })
      await page.waitForTimeout(200)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `${name} fits ${width}px`)
      await page.screenshot({ animations: 'disabled', path: resolve(output, `${name}-${width}.png`) })
    }
    await page.goto(base)
    await page.goto(`${base}?folder=browser&document=browser-guide`)
    await page.getByRole('link', { name: 'browser reference' }).click()
    await page.getByText('Prefer stable accessible names and confirm visible outcomes.').waitFor()
    await page.getByRole('button', { name: /Back/ }).first().click()
    await page.getByRole('link', { name: 'browser reference' }).waitFor()
    await page.goto(base)
    await page.getByRole('button', { name: 'New skill', exact: true }).click()
    await page.getByRole('button', { name: 'Write instructions' }).click()
    assert.equal(await page.getByLabel('Name', { exact: true }).getAttribute('aria-invalid'), 'true')
    await page.getByText('Required', { exact: true }).first().waitFor()
    await page.screenshot({ animations: 'disabled', path: resolve(output, `create-required-error-${width}.png`) })
    await page.getByLabel('Name', { exact: true }).fill('Write a clear report')
    await page.getByLabel('When should an agent use it?').fill('Use when a user asks for a report they can share.')
    await page.getByLabel('Category', { exact: true }).fill('Authoring')
    await page.screenshot({ animations: 'disabled', path: resolve(output, `create-${width}.png`) })
    await page.getByRole('button', { name: 'Write instructions' }).click()
    await page.getByRole('textbox', { name: 'Markdown source' }).waitFor()
    await page.getByRole('textbox', { name: 'Markdown source' }).fill('# Report\n\nStart with the requested conclusion.')
    await page.getByRole('button', { name: 'Save version' }).click()
    await page.getByText('Start with the requested conclusion.').waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Platform skills preview and journeys passed: ${output}`)
} finally {
  await browser.close()
  if (process.env.PLATFORM_SKILLS_KEEP_SERVER !== '1') await stopProcess(server)
}
