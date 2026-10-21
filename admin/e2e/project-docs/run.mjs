import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const output = resolve(process.env.PROJECT_DOCS_SCREENSHOT_DIRECTORY ?? 'e2e/screenshots/project-docs')
const statusOnly = process.env.PROJECT_DOCS_CASES === 'status'
assert.ok(!process.env.PROJECT_DOCS_CASES || statusOnly, 'Select status or leave PROJECT_DOCS_CASES unset')
await mkdir(output, { recursive: true })
const admin = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', (error) => { errors.push(String(error)); console.error(String(error)) })
    for (const view of statusOnly ? [] : ['columns', 'tree', 'list']) {
      console.log(`Project Docs journey: ${view}, ${width}px`)
      await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?view=${view}`)
      assert.equal(await page.evaluate(() => window.__projectDocsFixture.contentAdmitted), true)
      const create = page.getByRole('button', { name: 'New', exact: true }).last()
      if (view === 'columns') {
        await page.getByText('Nothing here yet. Use New to add a document.', { exact: true }).waitFor()
        assert.equal(await page.getByText(/drop a file/).count(), 0)
        await page.screenshot({ path: resolve(output, `writable-empty-${width}.png`) })
      }
      await create.click().catch(async (error) => {
        await page.screenshot({ path: resolve(output, `failed-${view}-${width}.png`) })
        console.error(await page.locator('body').innerText())
        throw error
      })
      await page.getByRole('menuitem', { name: 'Document', exact: true }).waitFor()
      assert.equal(await page.getByRole('menuitem', { name: 'Space…', exact: true }).count(), 0)
      await page.screenshot({ path: resolve(output, `new-${view}-${width}.png`) })
      await page.getByRole('menuitem', { name: 'Document', exact: true }).click()
      const title = page.getByLabel('Document title', { exact: true })
      await title.waitFor()
      await page.evaluate(() => window.__projectDocsFixture.settled())
      assert.equal(await title.evaluate((element) => element.closest('[inert]') === null), true,
        'settlement releases the editor only after its incoming layer becomes interactive')
      await title.fill('Email approval decisions')
      await page.screenshot({ path: resolve(output, `editor-${view}-${width}.png`) })
      await page.getByRole('button', { name: 'Save as draft', exact: true }).click()
      await page.getByRole('heading', { name: 'Email approval decisions', exact: true }).last().waitFor()
        .catch(async (error) => {
          await page.screenshot({ path: resolve(output, `failed-saved-${view}-${width}.png`) })
          console.error(await page.locator('body').innerText())
          console.error(await page.evaluate(() => ({ state: window.__projectDocsFixture,
            layers: [...document.querySelectorAll('[data-phone-navigation-layer]')]
              .map((layer) => [layer.dataset.phoneNavigationLayer, layer.dataset.phoneNavigationPathname]) })))
          throw error
        })
      const state = await page.evaluate(() => window.__projectDocsFixture)
      const creates = state.writes.filter((write) => write.path.endsWith('/pages'))
      assert.equal(creates.length, 1)
      assert.equal(creates[0].path, `/api/knowledge-base/spaces/${state.spaceId}/pages`)
      assert.equal(creates[0].body.title, 'Email approval decisions')
      assert.equal(state.reads.filter(path => path.includes('/page-creations/')).length, 2)
      assert.equal(state.writes.some((write) => write.path === '/api/knowledge-base/spaces'), false)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await page.screenshot({ path: resolve(output, `saved-${view}-${width}.png`) })
    }
    const footer = page.locator('[data-finder-status-bar]:visible')
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=pending`)
    await page.waitForFunction(() => window.__projectDocsFixture?.writes
      .some(write => write.path.endsWith('/documents')))
    await page.locator('[data-phone-navigation-layer="current"]').waitFor()
    await page.getByText('Loading documents…', { exact: true }).first().waitFor()
    assert.equal(await page.getByText('0 items', { exact: true }).count(), 0)
    if (width === 1280) await footer.getByText('Loading documents…', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `ensure-pending-${width}.png`) })
    await page.evaluate(() => window.__projectDocsFixture.releaseEnsure())
    await page.getByRole('button', { name: 'New', exact: true }).last().waitFor()
    if (width === 1280) await footer.getByText('0 items', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `ensure-empty-${width}.png`) })
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=error`)
    await page.getByText('Couldn’t load these documents.', { exact: false }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'New', exact: true }).count(), 0)
    assert.equal(await page.getByText('0 items', { exact: true }).count(), 0)
    if (width === 1280) await footer.getByText('Couldn’t load your documents.', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(output, `retry-${width}.png`) })
    await page.getByRole('button', { name: 'Retry', exact: true }).click()
    await page.getByRole('button', { name: 'New', exact: true }).last().waitFor()
    if (width === 1280) await footer.getByText('0 items', { exact: true }).waitFor()
    await page.goto(`${ADMIN_URL}/e2e/project-docs/index.html?state=readonly`)
    await page.getByRole('heading', { name: 'Email decisions', exact: true }).first().waitFor()
    assert.equal(await page.getByRole('button', { name: 'New', exact: true }).count(), 0)
    await page.getByText('Nothing here yet.', { exact: true }).waitFor()
    assert.equal(await page.getByText(/use New/).count(), 0, 'read-only emptiness never names an unavailable action')
    await page.screenshot({ path: resolve(output, `readonly-${width}.png`) })
    assert.deepEqual(errors, [])
    await context.close()
  }
  const verified = statusOnly ? 'initial pending, empty, error/retry and read-only'
    : 'creation, canonical destination, read-only and retry'
  console.log(`Project Docs ${verified} passed: ${output}`)
} finally {
  await browser.close()
  await stopProcess(admin)
}
