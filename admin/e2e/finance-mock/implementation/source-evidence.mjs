import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_SOURCE_BASE === '1'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}')
const dirty = git('status', '--porcelain')
if (base) assert.equal(git('diff', requiredBase, '--', 'admin/src'), '', 'Capture the actual product base before edits')
const root = process.env.FINANCE_EVIDENCE_DIR
assert.ok(root, 'Set FINANCE_EVIDENCE_DIR outside Git')
const output = resolve(root, base ? 'before' : 'after', new Date().toISOString().replaceAll(':', '-'))
await mkdir(output, { recursive: true })
const assignment = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8')).groups.find(group => group.id === '07')
const server = await startBusinessServer({ cacheName: `source-evidence-${base ? 'base' : 'after'}` })
let browser, active
const captures = [], errors = [], requests = [], flows = [], downloads = []
const hash = data => createHash('sha256').update(data).digest('hex')
try {
  const health = await fetch(`${ADMIN_URL}/e2e/finance-mock/index.html`)
  assert.ok(health.ok && (await health.text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: 'en-GB' })
    const page = await context.newPage(); active = page
    page.setDefaultTimeout(15000); page.setDefaultNavigationTimeout(180000)
    page.on('pageerror', error => errors.push(String(error)))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.on('request', request => { if (request.url().includes('/api/')) requests.push(request.url()) })
    const screen = id => page.locator(`[data-finance-screen="${id}"]`).filter({ visible: true }).last()
    const wait = async id => {
      await screen(id).waitFor()
      await screen(id).getByText('Loading page…', { exact: true }).waitFor({ state: 'hidden' })
      await page.evaluate(() => document.fonts.ready)
      await page.locator('img').evaluateAll(images => Promise.all(images.map(image => image.decode().catch(() => undefined))))
    }
    const start = async id => {
      await page.goto(`${ADMIN_URL}/e2e/finance-mock/index.html?screen=${id}&assistant=1`, { waitUntil: 'domcontentloaded' })
      await wait(id)
    }
    const click = name => page.getByRole('button', { name, exact: true }).click()
    const capture = async (name, id) => {
      await wait(id)
      const owner = page.getByRole('dialog').last()
      const scroller = await owner.isVisible() ? owner.locator('[data-dialog-body]')
        : screen(id).locator('.admin-page-body')
      // Dialog has its own shared scrolling region; discover it by actual scroll geometry.
      const scrollSelector = await owner.isVisible() ? '[role="dialog"] .overflow-y-auto' : `[data-finance-screen="${id}"] .admin-page-body`
      const positions = await page.locator(scrollSelector).evaluateAll(nodes => nodes.map((node, index) => ({
        index, top: node.scrollTop, maximum: node.scrollHeight - node.clientHeight, height: node.clientHeight,
      })).filter(item => item.height && item.maximum > 1))
      const paths = []
      const save = async suffix => {
        const path = resolve(output, `${name}-${width}${suffix}.png`)
        await page.screenshot({ path, animations: 'disabled' }); paths.push({ path, sha256: hash(await readFile(path)) })
      }
      await save('')
      for (const position of positions) {
        for (let top = position.height; top < position.maximum + position.height; top += position.height) {
          await page.locator(scrollSelector).nth(position.index).evaluate((node, value) => { node.scrollTop = value }, Math.min(top, position.maximum))
          await save(`-scroll-${position.index}-${Math.min(top, position.maximum)}`)
          if (top >= position.maximum) break
        }
        await page.locator(scrollSelector).nth(position.index).evaluate((node, top) => { node.scrollTop = top }, position.top)
      }
      const geometry = await page.evaluate(() => ({
        documentOverflow: document.documentElement.scrollWidth > innerWidth + 1,
        bodyOverflow: [...document.querySelectorAll('.admin-page-body, [role="dialog"]')]
          .filter(node => node.getClientRects().length).some(node => node.scrollWidth > node.clientWidth + 1),
        duplicateIds: [...document.querySelectorAll('input[id],select[id],textarea[id]')].map(node => node.id)
          .filter((id, index, ids) => ids.indexOf(id) !== index),
        theme: document.documentElement.dataset.theme,
      }))
      assert.equal(geometry.documentOverflow, false, name)
      if (!base) { assert.equal(geometry.bodyOverflow, false, name); assert.deepEqual(geometry.duplicateIds, [], name) }
      captures.push({ name, id, width, paths, positions, ...geometry, text: await screen(id).innerText() })
      console.log(`Captured ${name} ${width}`)
    }
    for (const id of assignment.ids) { await start(id); await capture(id, id) }
    if (!base) {
      await start('receipts')
      await page.getByLabel('Search receipts', { exact: true }).fill('OL-1082')
      await page.getByRole('row').filter({ hasText: 'OL-1082' }).getByRole('button').first().click(); await wait('receipt_review')
      await click('Open original'); await wait('receipt_source')
      const footer = screen('receipt_source').locator('.admin-page-footer')
      const before = await footer.boundingBox()
      await screen('receipt_source').locator('.admin-page-body').evaluate(node => { node.scrollTop = node.scrollHeight })
      assert.deepEqual(await footer.boundingBox(), before)
      await click('Next page'); await wait('receipt_source_2'); await capture('ordinary-missing-page', 'receipt_source_2')
      await click('Previous page'); await wait('receipt_source')
      await click('View original'); await page.getByRole('dialog').waitFor(); await capture('ordinary-shared-viewer', 'receipt_source')
      await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' })
      const event = page.waitForEvent('download'); await click('Download original')
      const download = await event, path = resolve(output, download.suggestedFilename()); await download.saveAs(path)
      downloads.push({ width, path, sha256: hash(await readFile(path)) })
      await click('Return to details'); await wait('receipt_review')
      flows.push({ width, flow: 'ordinary receipt → original → page 2 recovery → shared viewer → download → return', pass: true })
    }
    await context.close()
  }
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
} catch (error) {
  errors.push(String(error))
  if (active && !active.isClosed()) await active.screenshot({ path: resolve(output, 'failure.png') }).catch(() => undefined)
  throw error
} finally {
  await writeFile(resolve(output, 'manifest.json'), JSON.stringify({ base, requiredBase, revision, tree, dirty,
    browser: browser?.version(), host: process.env.COMPUTERNAME, captures, flows, downloads, errors, requests }, null, 2))
  await browser?.close(); await server.close(); console.log(output)
}
