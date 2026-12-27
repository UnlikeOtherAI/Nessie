import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { verifyPdfScroll } from './pdf-scroll.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.ATTACHMENT_VIEWER_EVIDENCE_DIR || 'e2e/screenshots/attachment-viewer')
// Enough pages to unmount canvases outside the observer's overscan region.
const pageCount = 20
const pdf = () => {
  const font = pageCount + 3
  const stream = font + 1
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${Array.from({ length: pageCount }, (_, i) => `${i + 3} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    ...Array.from({ length: pageCount }, () =>
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 600] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  const content = '0.2 0.4 0.8 rg 40 40 320 520 re f BT /F1 24 Tf 40 570 Td (Attachment preview) Tj ET'
  objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`)
  let file = '%PDF-1.4\n'
  const offsets = [0]
  objects.forEach((object, index) => { offsets.push(file.length); file += `${index + 1} 0 obj\n${object}\nendobj\n` })
  const start = file.length
  const size = objects.length + 1
  file += `xref\n0 ${size}\n0000000000 65535 f \n${offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(file + `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`)
}
const longText = Buffer.from(Array.from({ length: 4500 }, (_, index) => `line ${index}: <script>window.evil=true</script>`).join('\n'))
const bytes = [longText, Buffer.from('{"answer":42}'), Buffer.from('const element = <h1>Safe source</h1>'), pdf(), Buffer.from('PK archive')]
const types = ['text/plain', 'application/json', 'application/octet-stream', 'application/pdf', 'application/zip']
const pdfAppearance = (locator) => locator.evaluate((element) => {
  const style = getComputedStyle(element)
  return { background: style.backgroundColor, border: style.borderTop, radius: style.borderRadius }
})

process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width !== 1280,
      isMobile: width !== 1280, acceptDownloads: true })
    let reads = 0
    let failDownload = false
    const errors = []
    await context.route('**/api/v1/tasks/projects', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: [] }),
    }))
    await context.route('**/api/attachments/*', (route) => {
      reads += 1
      if (failDownload) return route.fulfill({ status: 503, body: 'Temporary unavailable' })
      const index = Number(new URL(route.request().url()).pathname.slice(-12)) - 1
      assert.equal(route.request().headers().authorization, 'Bearer attachment-viewer-fixture')
      return route.fulfill({ contentType: types[index], body: bytes[index] })
    })
    await context.route('**/api/v1/knowledge/pages/*/versions/*/download?draftRevision=0', (route) =>
      failDownload ? route.fulfill({ status: 503 }) : route.fulfill({ contentType: 'application/pdf', body: bytes[3] }))
    await context.route('**/api/v1/knowledge/pages/*/attachments', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: [] }),
    }))
    await context.route('**/api/v1/knowledge/messages/*/attachments', (route) => route.fulfill({
      contentType: 'application/json', body: JSON.stringify({ data: types.map((mime, index) => ({
        id: `10000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        organizationId: '10000000-0000-4000-8000-000000000099',
        messageId: '10000000-0000-4000-8000-000000000080',
        filename: ['pasted-source.txt', 'settings.json', 'component.tsx', 'report.pdf', 'archive.zip'][index],
        mime, kind: 'file', sizeBytes: String(bytes[index].length), hasThumbnail: false,
        createdAt: '2026-10-20T12:00:00Z',
      })) }),
    }))
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html`, { waitUntil: 'domcontentloaded' })
    const files = page.getByRole('region', { name: 'Chat files' }).getByTestId('attachment-file-open')
    await files.first().waitFor()
    assert.equal(reads, 0, 'file content stays unloaded until the pill is opened')
    for (const button of await files.all()) assert.ok((await button.boundingBox()).height >= 44)
    await page.screenshot({ path: resolve(evidence, `${width}-files.png`) })
    // Tap the icon/left edge rather than the old tiny arrow.
    await files.first().click({ position: { x: 16, y: 22 } })
    const viewer = page.getByTestId('attachment-viewer')
    await viewer.locator('pre').waitFor()
    await viewer.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)))
    assert.ok((await viewer.locator('pre').innerText()).includes('line 4499:'))
    assert.equal(await page.evaluate(() => window.evil), undefined)
    const download = viewer.getByRole('button', { name: 'Download pasted-source.txt', exact: true })
    assert.ok((await download.boundingBox()).height >= 44, JSON.stringify(await download.boundingBox()))
    await page.screenshot({ path: resolve(evidence, `${width}-text.png`) })
    const done = page.waitForEvent('download')
    await download.click()
    assert.deepEqual(await readFile(await (await done).path()), longText)
    failDownload = true
    await download.click()
    await viewer.getByRole('alert').waitFor()
    failDownload = false
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    assert.equal(await files.first().evaluate((element) => element === document.activeElement), true)
    for (const name of ['settings.json', 'component.tsx']) {
      await page.getByRole('region', { name: 'Chat files' }).getByRole('button', { name: `View ${name}`, exact: true }).click()
      await viewer.locator('pre').waitFor()
      await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    }
    await files.nth(3).click()
    const canvas = viewer.locator('canvas').first()
    await canvas.waitFor()
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 0)
    const originalWidth = await canvas.evaluate((element) => element.width)
    await viewer.getByRole('button', { name: 'Zoom in', exact: true }).click()
    await page.waitForFunction((before) => document.querySelector('canvas')?.width > before, originalWidth)
    await viewer.getByRole('button', { name: 'Zoom out', exact: true }).click()
    await verifyPdfScroll(page, viewer.getByTestId('pdf-preview'))
    for (const button of await viewer.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44)
    await page.screenshot({ path: resolve(evidence, `${width}-pdf.png`) })
    const chatPdfAppearance = await pdfAppearance(viewer.getByTestId('pdf-preview'))
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    await files.nth(4).click()
    await viewer.getByText('Preview is not available for this file.', { exact: false }).waitFor()
    assert.equal(await viewer.locator('img, iframe').count(), 0)
    await page.screenshot({ path: resolve(evidence, `${width}-unsupported.png`) })
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    // Mail owns the same doorway and shell.
    await page.getByTestId('email-attachments').getByRole('button', { name: 'View settings.json', exact: true }).click()
    await viewer.locator('pre').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 1)
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    if (width !== 1280) {
      assert.equal(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true)
      const row = page.getByRole('region', { name: 'Chat message' }).locator('article')
      const rowFile = row.getByTestId('attachment-file-open').first()
      const toolbar = row.getByTestId('message-actions')
      await rowFile.waitFor()
      await row.scrollIntoViewIfNeeded()
      assert.equal(await row.getAttribute('data-actions-open'), 'false')
      assert.equal(await toolbar.isVisible(), false)
      // Real touch events must activate just the attachment's doorway, even at its left edge.
      await rowFile.tap({ position: { x: 16, y: 22 } })
      await viewer.locator('pre').waitFor()
      assert.equal(await row.getAttribute('data-actions-open'), 'false', 'file tap also toggled message actions')
      assert.equal(await toolbar.isVisible(), false)
      await viewer.getByRole('button', { name: 'Close preview', exact: true }).tap()
      assert.equal(await rowFile.evaluate((element) => element === document.activeElement), true)
      assert.equal(await toolbar.isVisible(), false, 'focus restoration reopened the toolbar')
      await row.getByText('Here is the long source file.', { exact: true }).tap()
      await toolbar.waitFor({ state: 'visible' })
      await toolbar.getByRole('button', { name: 'Reply in thread', exact: true }).waitFor()
      await toolbar.getByRole('button', { name: 'Add emoji reaction', exact: true }).waitFor()
      for (const button of await toolbar.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44)
      await page.screenshot({ path: resolve(evidence, `${width}-message-actions.png`) })
      // An already-open Reply/reaction overlay gives way when the file is opened.
      await rowFile.tap({ position: { x: 16, y: 22 } })
      await viewer.locator('pre').waitFor()
      assert.equal(await row.getAttribute('data-actions-open'), 'false', 'file tap retained the prior toolbar')
      assert.equal(await toolbar.isVisible(), false)
      assert.equal(await page.getByRole('dialog').count(), 1)
      await viewer.evaluate((panel) => Promise.all(panel.getAnimations().map((animation) => animation.finished)))
      await page.screenshot({ path: resolve(evidence, `${width}-message-file.png`) })
      await viewer.getByRole('button', { name: 'Close preview', exact: true }).tap()
      assert.equal(await rowFile.evaluate((element) => element === document.activeElement), true)
      assert.equal(await toolbar.isVisible(), false)
    }
    assert.deepEqual(errors, [])
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?documents=1`, { waitUntil: 'domcontentloaded' })
    const documentCanvas = page.locator('canvas').first()
    const documentPreview = page.getByTestId('pdf-preview')
    await documentCanvas.waitFor()
    await page.waitForFunction(() => document.querySelector('canvas')?.width > 0)
    await verifyPdfScroll(page, documentPreview)
    await page.screenshot({ path: resolve(evidence, `${width}-documents-pdf.png`) })
    assert.deepEqual(await pdfAppearance(documentPreview), chatPdfAppearance,
      'Documents and chat use the same PDF frame')
    const documentDownload = page.getByTestId('knowledge-detail-action-bar')
      .getByRole('button', { name: 'Download', exact: true })
    failDownload = true
    await documentDownload.click()
    const failure = page.getByRole('alert').filter({ hasText: 'Could not download this file. Try again.' })
    await failure.waitFor()
    assert.equal(await documentPreview.isVisible(), true)
    failDownload = false
    const retried = page.waitForEvent('download')
    await documentDownload.click()
    assert.deepEqual(await readFile(await (await retried).path()), bytes[3])
    await failure.waitFor({ state: 'detached' })
    if (width === 1280) {
      // HTML has a header menu instead of the file action bar. A failed read
      // and a failed download must each keep their own recovery action.
      const html = Buffer.from('<!doctype html><html><body><h1>Quarterly report</h1></body></html>')
      failDownload = true
      await page.route('**/api/v1/knowledge/pages/*/versions/*/download?draftRevision=0', (route) =>
        failDownload ? route.fulfill({ status: 503 }) : route.fulfill({ contentType: 'text/html', body: html }))
      await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?documents=1&filename=report.html`)
      const retry = page.getByTestId('html-studio').getByRole('button', { name: 'Retry', exact: true })
      const more = page.getByRole('button', { name: 'More file actions' })
      const full = page.getByRole('menuitem', { name: 'Full-size preview' })
      const save = page.getByRole('menuitem', { name: 'Download', exact: true })
      await retry.waitFor()
      await more.click()
      assert.equal(await full.isDisabled(), true)
      await save.click()
      await failure.waitFor()
      assert.equal(await retry.isVisible(), true)
      failDownload = false
      await more.click()
      const saved = page.waitForEvent('download')
      await save.click()
      assert.deepEqual(await readFile(await (await saved).path()), html)
      await failure.waitFor({ state: 'detached' })
      await retry.click()
      await page.getByTestId('html-workbench').waitFor()
      await more.click()
      await full.click()
      await page.frameLocator('[data-testid="html-file-preview"]').getByRole('heading', { name: 'Quarterly report' }).waitFor()
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS attachment viewer ${width}: tap, lazy text/code, PDF zoom/pages, downloads, mail shell${
      width !== 1280 ? ', real-row toolbar ownership and focus' : ''}`)
  }
  console.log(`Evidence: ${evidence}`)
} finally {
  await browser.close()
  await stopProcess(server)
}
