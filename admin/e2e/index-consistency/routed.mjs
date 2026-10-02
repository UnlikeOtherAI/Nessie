import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { assertFreshServersAvailable, startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installRoutedIndexFixtures } from './routed-fixtures.mjs'

const artifacts = process.env.NESSIE_INDEX_ARTIFACTS_DIR ?? resolve('e2e/screenshots/index-consistency-routed')
await mkdir(artifacts, { recursive: true })
await assertFreshServersAvailable()
const server = await startAdmin()
const browser = await launchBrowser()
const results = []
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [390, 820, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 950 }, hasTouch: width < 1000 })
    const fixtures = await installRoutedIndexFixtures(context)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => errors.push(String(error)))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    for (const [name, path] of [
      ['feedback', '/feedback'], ['pricing', '/admin/advanced/pricing'],
      ['teams', '/admin/teams'], ['statuses', '/settings/status'],
      ['agents', '/admin/agents'], ['triggers', '/admin/automations'],
      ['computers', '/admin/computers'], ['projects', '/projects/directory'],
      ['research', '/knowledge-base/views/deep-water-research'],
    ]) {
      console.log(`Checking ${name} at ${width}px`)
      await page.goto(ADMIN_URL + path)
      const footer = page.locator('.admin-page-footer').filter({ has: page.getByLabel('Items per page') }).last()
      await footer.getByLabel('Items per page').waitFor().catch(async (error) => {
        await page.screenshot({ path: resolve(artifacts, `${name}-${width}-failure.png`), fullPage: true })
        throw new Error(`${name} at ${width}px: ${JSON.stringify({ errors, unhandled: fixtures.unhandled })}`, { cause: error })
      })
      if (name === 'research') await footer.locator('..').getByText('No research yet', { exact: true }).waitFor()
      if (name === 'statuses') await footer.locator('..').getByText('Available', { exact: true }).waitFor()
      if (!['statuses', 'research'].includes(name)) {
        await footer.getByLabel('Items per page').selectOption('10')
        await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
        await footer.getByRole('button', { name: 'Next page', exact: true }).click()
        await footer.getByText('Page 2 of 4', { exact: true }).waitFor()
      }
      const geometry = await footer.evaluate((node) => {
        const body = node.parentElement.querySelector('.admin-page-body')
        const before = node.getBoundingClientRect()
        body.scrollTop = body.scrollHeight
        const after = node.getBoundingClientRect()
        return {
          top: after.top, bottom: after.bottom, bodyBottom: body.getBoundingClientRect().bottom,
          moved: after.top - before.top, viewport: innerHeight,
          documentWidth: document.documentElement.scrollWidth, viewportWidth: innerWidth,
        }
      })
      assert.ok(geometry.documentWidth <= geometry.viewportWidth + 1, JSON.stringify(geometry))
      assert.ok(geometry.bottom <= geometry.viewport + 1, JSON.stringify(geometry))
      // The phone web tab bar owns the last 56 pixels; tablets and desktop do not.
      assert.ok(geometry.bottom >= geometry.viewport - 57, JSON.stringify(geometry))
      assert.ok(geometry.bodyBottom <= geometry.top + 1, JSON.stringify(geometry))
      assert.equal(geometry.moved, 0, 'scrolling the rows must leave the pagination row fixed')
      if (!['statuses', 'research'].includes(name)) {
        await footer.getByRole('button', { name: 'Previous page', exact: true }).click()
        await footer.getByText('Page 1 of 4', { exact: true }).waitFor()
      }
      if (name === 'pricing') {
        await page.getByText('Cached input $/M: $0.1', { exact: true }).first().waitFor()
        await page.getByText('Cache read $/M: $0.5', { exact: true }).first().waitFor()
        await page.getByText('Cached output $/M: $0.25', { exact: true }).first().waitFor()
        await page.getByText('Cache write $/M: $0.75', { exact: true }).first().waitFor()
      }
      await page.screenshot({ path: resolve(artifacts, `${name}-${width}.png`), fullPage: true })
      results.push({ name, width, path, ...geometry })
      if (name === 'research') {
        await footer.locator('..').getByRole('heading', { level: 1, name: 'Research', exact: true }).waitFor()
        await footer.locator('..').getByRole('button', { name: 'Back to Knowledge', exact: true }).click()
        await page.waitForURL(`${ADMIN_URL}/knowledge-base`)
      }
    }
    assert.deepEqual(errors, [])
    assert.deepEqual(fixtures.unhandled, [])
    await context.close()
  }
  await writeFile(resolve(artifacts, 'checks.json'), JSON.stringify(results, null, 2) + '\n')
  console.log(`Routed index geometry passed at three widths; screenshots: ${artifacts}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
