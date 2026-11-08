import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { relative, resolve } from 'node:path'
import { launchBrowser } from '../../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../../navigation/lib/config.mjs'
import { startBusinessServer } from './business-server.mjs'

const requiredBase = 'ff358d2662a1e8be94da4d62e81eef4cea519e35'
const base = process.env.FINANCE_SOURCE_BASE === '1'
const git = (...args) => execFileSync('git', args, { cwd: REPO_ROOT, encoding: 'utf8' }).trim()
const revision = git('rev-parse', 'HEAD'), tree = git('rev-parse', 'HEAD^{tree}')
const dirty = git('status', '--porcelain')
if (base) assert.equal(git('diff', requiredBase, '--', 'admin/vite.config.ts', 'pnpm-lock.yaml'), '',
  'Immutable source runs retain the required-base compiler configuration and dependency lock')
const root = process.env.FINANCE_EVIDENCE_DIR
assert.ok(root, 'Set FINANCE_EVIDENCE_DIR outside Git')
const output = resolve(root, base ? 'before' : 'after', new Date().toISOString().replaceAll(':', '-'))
await mkdir(output, { recursive: true })
const assignment = JSON.parse(await readFile(resolve(REPO_ROOT,
  'docs/testing/finance-mock/completeness-20261107/layout/assignments.json'), 'utf8')).groups.find(group => group.id === '07')
const loadedBase = new Map()
const server = await startBusinessServer({ cacheName: `source-evidence-${base ? 'base' : 'after'}`, plugins: [
  ...base ? [{ name: 'complete-required-base-source', enforce: 'pre', load(id) {
    const path = relative(REPO_ROOT, id.split('?')[0]).replaceAll('\\', '/')
    if (/^(admin\/src|packages|executor\/packages)\//.test(path) && /\.(tsx?|css|json)$/.test(path)) {
      // Every local product module is pinned, including CSS, locale/inventory JSON,
      // the route owner, shared UI and source dependencies. An absent base file fails loudly.
      const source = execFileSync('git', ['show', `${requiredBase}:${path}`], { cwd: REPO_ROOT, encoding: 'utf8' })
      loadedBase.set(path, createHash('sha256').update(source).digest('hex'))
      return source
    }
  } }] : [], {
  name: 'source-evidence-route-fixture', config: () => ({ resolve: { alias: {
    '@nessie/site-agent-browser': resolve(REPO_ROOT, 'packages/site-agent-browser/src/index.ts'),
  } } }), transform(code, id) {
    if (id.replaceAll('\\', '/').endsWith('/e2e/finance-mock/fixture.tsx')) return code.replace(
      'void initializeLocalization()', 'Object.assign(window, { __financeSourceNavigate: path => router.navigate(path) });\nvoid initializeLocalization()')
  },
}] })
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
          await page.locator(scrollSelector).nth(position.index).evaluate((node, value) => { node.scrollTop =
            value }, Math.min(top, position.maximum))
          await save(`-scroll-${position.index}-${Math.min(top, position.maximum)}`)
          if (top >= position.maximum) break
        }
        await page.locator(scrollSelector).nth(position.index).evaluate((node, top) => { node.scrollTop = top },
          position.top)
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
    for (const id of assignment.ids) {
      if (id.startsWith('evidence_view_new')) {
        await start('transaction_new'); await click('Manage receipt evidence'); await wait('new_transaction_evidence')
        await click('Choose existing receipt'); await wait('new_transaction_evidence_pick')
        await screen('new_transaction_evidence_pick').getByRole('button').filter({ hasText: 'OfficeLab.pdf' }).click()
        await wait('new_transaction_evidence')
        await page.evaluate(path => window.__financeSourceNavigate(path), `/finance/${id}`)
        await wait(id)
      } else await start(id)
      await capture(id, id)
    }
    await start('receipt_source_download')
    await page.evaluate(() => { window.__sourceCreateUrl = URL.createObjectURL; URL.createObjectURL = () => { throw new Error('Controlled download refusal') } })
    await click('Download original'); await page.getByRole('alert').filter({ hasText: 'download' }).waitFor()
    await capture('download-failed', 'receipt_source_download')
    await page.evaluate(() => { URL.createObjectURL = window.__sourceCreateUrl })
    const retry = page.waitForEvent('download'); await click('Download original')
    const retried = await retry, retryPath = resolve(output, `retried-${width}-${retried.suggestedFilename()}`)
    await retried.saveAs(retryPath)
    downloads.push({ width, path: retryPath, sha256: hash(await readFile(retryPath)) })
    await capture('download-retry', 'receipt_source_download')
    await page.keyboard.press('Escape')
    if (!base) await wait('receipt_source')
    flows.push({ width, flow: 'cold available download → refusal → visible error → same-file retry → Escape', pass: true })
    await start('transactions')
    await page.getByLabel('Search transactions', { exact: true }).fill('OL-1082')
    await page.getByRole('row').filter({ hasText: 'OL-1082' }).getByRole('button').first().click(); await wait('transaction')
    await click('Manage receipt evidence'); await wait('transaction_evidence')
    await click('Attach another original'); await wait('transaction_evidence_attach')
    await click('Attach original'); await page.getByRole('alert').filter({ hasText: 'Choose a file first.' }).waitFor()
    await capture('attach-required', 'transaction_evidence_attach')
    const input = () => screen('transaction_evidence_attach').locator('input[type=file]')
    await input().setInputFiles({ name: 'unsupported.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') })
    await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    await capture('attach-invalid', 'transaction_evidence_attach')
    await click(base ? 'Cancel' : 'Close'); await wait('transaction_evidence')
    await click('Attach another original'); await wait('transaction_evidence_attach')
    assert.equal(await input().inputValue(), '')
    const bytes = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 480
      const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 320, 480)
      ctx.fillStyle = 'black'; ctx.font = '20px sans-serif'; ctx.fillText('Original evidence 07', 15, 45)
      return canvas.toDataURL('image/png').split(',')[1]
    }), 'base64')
    await input().setInputFiles({ name: 'Original-evidence-with-a-long-unbroken-reference-20261107.png', mimeType: 'image/png', buffer: bytes })
    await page.getByText('Checking selected files…', { exact: true }).waitFor({ state: 'hidden' })
    await capture('attach-selected', 'transaction_evidence_attach')
    await click(base ? 'Cancel' : 'Close'); await wait('transaction_evidence')
    await click('Attach another original'); await wait('transaction_evidence_attach')
    assert.equal(await input().inputValue(), '')
    await page.keyboard.press('Escape')
    if (base) { await click('Cancel') }
    await wait('transaction_evidence')
    flows.push({ width, flow: 'ordinary transaction attachment required/invalid/selected → Cancel → reopen empty → Escape', pass: true })
    await click('Choose existing receipt'); await wait('transaction_evidence_pick')
    await click(base ? 'Cancel' : 'Close'); await wait('transaction_evidence')
    await click('Choose existing receipt'); await wait('transaction_evidence_pick')
    const pick = screen('transaction_evidence_pick').getByRole('button').filter({ hasText: 'OfficeLab.pdf' })
    await pick.focus(); await page.keyboard.press('Enter'); await wait('transaction_evidence')
    await click('Unlink receipt only'); await wait('transaction_evidence_unlinked'); await capture('unlink-existing', 'transaction_evidence_unlinked')
    if (base) await page.getByRole('button', { name: 'Back', exact: true }).click()
    else await page.keyboard.press('Escape')
    await wait('transaction_evidence')
    await capture('evidence-empty', 'transaction_evidence')
    await click('Choose existing receipt'); await wait('transaction_evidence_pick')
    await screen('transaction_evidence_pick').getByRole('button').filter({ hasText: 'OfficeLab.pdf' }).click()
    await wait('transaction_evidence')
    flows.push({ width, flow: 'ordinary picker Cancel → keyboard choice → unlink → close empty home → choose again', pass: true })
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
    productRevision: base ? requiredBase : revision, loadedBase: Object.fromEntries(loadedBase),
    browser: browser?.version(), host: process.env.COMPUTERNAME, captures, flows, downloads, errors, requests },
      null, 2))
  await browser?.close(); await server.close(); console.log(output)
}
