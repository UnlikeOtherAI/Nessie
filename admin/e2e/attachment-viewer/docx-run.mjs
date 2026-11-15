import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.DOCX_IMPORT_EVIDENCE_DIR || '/tmp/nessie-docx-evidence')
process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, acceptDownloads: true })
    const errors = []
    const requests = []
    let refuseDownload = false
    await context.route('**/api/**', route => {
      const path = new URL(route.request().url()).pathname
      requests.push(path)
      if (/\/spaces\/[^/]+$/.test(path)) return route.fulfill({ json: { data: null } })
      if (new URL(route.request().url()).pathname.endsWith('/contents')) return route.fulfill({ json: { data: {
        extractionId: '10000000-0000-4000-8000-000000000070', status: 'ready', error: null,
        totalPages: null, processedPages: 0, totalSections: 1, complete: true, nextSection: null,
        totalMatches: null, sections: [{ index: 0, page: null, start: 0, end: 200,
          text: 'Autumn project plan\n\nA short plan for the next release.\n\nReview the draft\nShare the final plan\n\nTask Owner\nReview Alex\n\nReference image\nReady for the team.' }],
      } } })
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: [] }) })
    })
    await context.route('**/api/knowledge-base/pages/*/versions/*/download', route => {
      assert.equal(route.request().headers().authorization, 'Bearer attachment-viewer-fixture')
      return route.fulfill(refuseDownload ? { status: 503, body: 'Unavailable' } : {
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        body: 'synthetic immutable Word original',
      })
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    page.on('pageerror', error => errors.push(error.stack ?? String(error)))
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?documents=1&filename=Autumn%20plan.docx`,
      { waitUntil: 'networkidle' })
    await page.getByTestId('readable-file-preview').waitFor().catch(async error => {
      throw new Error(`${error.message}\n${errors.join(' | ')}\n${requests.join(' | ')}\n${await page.locator('body').innerText()}`)
    })
    await page.screenshot({ path: resolve(evidence, `legacy-read-${width}.png`), fullPage: true })
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?docx=1`, { waitUntil: 'networkidle' })
    await page.getByText('Formatting may differ from the original.', { exact: true }).waitFor().catch(async error => {
      throw new Error(`${error.message}\n${errors.join(' | ')}\n${requests.join(' | ')}\n${await page.locator('body').innerText()}`)
    })
    const body = page.getByTestId('native-docx-body')
    assert.equal(await body.locator('h1').first().textContent(), 'Autumn project plan')
    assert.equal(await body.locator('li').count(), 2)
    assert.equal(await body.locator('table').count(), 1)
    assert.equal(await body.locator('img').count(), 1)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'reader fits the viewport')
    await page.screenshot({ path: resolve(evidence, `native-read-${width}.png`), fullPage: true })
    const downloadTarget = await page.getByRole('button', { name: 'Download original', exact: true }).boundingBox()
    assert.ok(downloadTarget.height >= 44, 'original download has a 44px touch target')
    const downloadEvent = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download original', exact: true }).click()
    const download = await downloadEvent
    assert.equal(download.suggestedFilename(), 'Autumn plan.docx', 'original filename survives the native title')
    assert.equal(await readFile(await download.path(), 'utf8'), 'synthetic immutable Word original')
    await page.getByRole('button', { name: 'Edit document', exact: true }).click()
    const editor = body.getByRole('textbox')
    const paragraph = editor.locator('p').filter({ hasText: 'A short plan' })
    await paragraph.click()
    await paragraph.evaluate(element => {
      const range = document.createRange()
      range.selectNodeContents(element); range.collapse(false)
      const selection = window.getSelection()
      selection.removeAllRanges(); selection.addRange(range)
    })
    await page.keyboard.type(' Updated by the team.')
    await page.locator('.kb-editor-body').evaluate(element => element.parentElement.scrollTo({ top: 0 }))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'editor fits the viewport')
    await page.screenshot({ path: resolve(evidence, `native-edit-${width}.png`), fullPage: true })
    await page.getByRole('button', { name: 'Save version', exact: true }).click()
    assert.match(await page.getByTestId('native-docx-saved').textContent(), /Updated by the team/)
    assert.equal(await body.locator('li').count(), 2)
    assert.equal(await body.locator('table').count(), 1)
    assert.equal(await body.locator('img').count(), 1, 'image survives a native edit and save')
    refuseDownload = true
    await page.getByRole('button', { name: 'Download original', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'Could not download the original' }).waitFor()
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`DOCX native editor fixture passed; evidence: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
