import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkWorkbookProgress } from './workbook-progress.mjs'

const baseline = process.env.DOCUMENT_PREVIEW_BASELINE === '1'
const evidence = process.env.DOCUMENT_PREVIEW_EVIDENCE_DIR ?? resolve(REPO_ROOT, 'e2e/screenshots/document-preview')
process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const id = '10000000-0000-4000-8000-000000000070'
const payload = (section, state = 'ready', query = '') => ({ extractionId: id, status: state,
  error: state === 'failed' ? 'Reader interrupted' : null, totalPages: null, processedPages: 0,
  totalSections: state === 'queued' ? 0 : 5, complete: state === 'ready', nextSection: section < 4 ? section + 1 : null,
  totalMatches: query ? query === 'invoice' ? 1 : 0 : null,
  sections: state === 'queued' || state === 'empty' || query && query !== 'invoice' ? [] : [{ index: section,
    page: null, start: section * 6000, end: section * 6000 + 52,
    text: section === 4 || query ? 'Final invoice INV-501: GBP 42.00. Last section.'
      : 'Readable document\n\nFirst paragraph. The original layout may differ.\n\n| Item | Amount |\n| --- | --- |\n| Invoice | GBP 42.00 |' }] })

try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width === 390 })
    let state = 'ready'
    let reads = 0
    let retryRequests = 0
    let pendingRetryPolls = 0
    const errors = []
    await context.route('**/api/**', async route => {
      const url = new URL(route.request().url())
      if (/\/knowledge\/spaces\/[^/]+$/.test(url.pathname)) return route.fulfill({ json: { data: null } })
      if (url.pathname.endsWith('/contents')) {
        reads++
        if (state === 'loading') { await new Promise(done => setTimeout(done, 1500)); state = 'ready' }
        if (state === 'http-error') return route.fulfill({ status: 503,
          json: { error: { code: 'TEMPORARY', message: 'Unavailable' } } })
        if (state === 'unsupported' || state === 'too-large') return route.fulfill({ status: state === 'unsupported' ? 415 : 413,
          json: { error: { code: state === 'unsupported' ? 'DOCUMENT_PREVIEW_UNSUPPORTED' : 'DOCUMENT_PROCESSING_LIMIT',
            message: 'Download this document.' } } })
        if (url.searchParams.get('retry') === '1') { retryRequests++; pendingRetryPolls = 2; state = 'queued' }
        else if (pendingRetryPolls && !--pendingRetryPolls) state = 'ready'
        const data = payload(Number(url.searchParams.get('section') ?? 0), state, url.searchParams.get('query') ?? '')
        if (pendingRetryPolls) { data.totalSections = 5; data.sections = payload(0, 'processing').sections }
        if (state === 'empty') { data.status = 'ready'; data.complete = true; data.totalSections = 0; data.nextSection = null }
        if (url.searchParams.get('query') === 'invoice') {
          data.sections[0].index = 4
          data.sections[0].matchExcerpt = data.sections[0].text
          data.sections[0].text = 'Original section ends in inv'
        }
        return route.fulfill({ json: { data } })
      }
      return route.fulfill({ json: { data: [] } })
    })
    const page = await context.newPage()
    page.setDefaultNavigationTimeout(120_000)
    page.on('pageerror', error => errors.push(String(error)))
    const open = async (filename, nextState = 'ready') => {
      state = nextState
      await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?documents=1&filename=${filename}`)
      await page.getByText(filename, { exact: true }).first().waitFor().catch(async error => {
        throw new Error(`${error.message}\n${errors.join(' | ')}\n${await page.locator('body').innerText()}`)
      })
    }
    const shot = async name => {
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} overflows`)
      const next = page.getByRole('button', { name: 'Next page', exact: true })
      if (await next.count()) {
        const bounds = await next.boundingBox()
        const toolbar = await page.getByTestId('knowledge-detail-action-bar').boundingBox()
        assert.ok(bounds.y + bounds.height <= toolbar.y, 'floating file actions cover section navigation')
      }
      await page.screenshot({ path: resolve(evidence, `${baseline ? 'before' : 'after'}-${width}-${name}.png`) })
    }
    await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?indexing=1`)
    const limitLabel = `Not indexed — larger than ${baseline ? 20 : 128} MB`
    await page.getByLabel(limitLabel, { exact: true }).waitFor()
    assert.equal(await page.getByLabel(limitLabel, { exact: true }).locator('title').textContent(), limitLabel)
    await shot('indexing-limit')
    // Each family enters through the real Documents file viewer and shared classifier.
    for (const extension of ['docx', 'xlsx', 'pptx', 'pages', 'numbers', 'key', 'odt', 'epub', 'eml', 'hwpx']) {
      if (extension === 'xlsx' && !baseline) {
        await page.goto(`${ADMIN_URL}/e2e/attachment-viewer/index.html?workbook=1`)
        await page.getByText('CZ_2', { exact: true }).waitFor()
        assert.equal(await page.getByRole('combobox', { name: 'Worksheet', exact: true }).inputValue(), 'outlets')
        assert.equal(await page.getByTestId('readable-file-preview').count(), 0)
        await shot(extension)
        continue
      }
      await open(`report.${extension}`)
      if (baseline) await page.getByText('No inline preview for this file type.', { exact: false }).waitFor()
      else {
        await page.getByTestId('readable-file-preview').getByText('First paragraph.', { exact: false }).waitFor()
        await page.getByRole('table').waitFor()
        assert.equal(await page.locator('iframe').count(), 0)
      }
      await shot(extension)
    }
    if (baseline) { await context.close(); continue }
    await open('report.docx', 'loading')
    await page.getByRole('status', { name: /Loading preview/ }).waitFor()
    await shot('loading')
    await page.getByText('First paragraph.', { exact: false }).waitFor()
    const search = page.getByRole('searchbox')
    await search.fill('invoice')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByText('Final invoice INV-501:', { exact: false }).waitFor()
    await shot('search')
    await page.getByRole('button', { name: 'Read part 5', exact: true }).click()
    await page.getByRole('spinbutton').fill('5')
    await page.getByRole('button', { name: 'Go', exact: true }).click()
    await page.getByText('Final invoice INV-501:', { exact: false }).waitFor()
    await shot('last-part')
    await search.fill('missing')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await page.getByText('No matches', { exact: false }).waitFor()
    assert.equal(await page.getByText('Matches: 0', { exact: true }).count(), 0)
    await shot('no-matches')
    for (const [mode, label] of [['queued', 'Preparing'], ['processing', 'Preparing'], ['failed', 'couldn’t finish'],
      ['empty', 'No readable text'], ['unsupported', 'No inline preview'],
      ['too-large', '128'], ['http-error', 'Couldn’t load']]) {
      await open('report.docx', mode)
      await page.getByText(label, { exact: false }).first().waitFor()
      await shot(mode)
      if (mode === 'empty') assert.equal(await page.getByRole('searchbox').count(), 0)
      if (mode === 'failed') {
        await page.getByRole('button', { name: 'Retry preparation', exact: true }).click()
        const preparing = page.getByText('Preparing this file', { exact: false })
        await preparing.waitFor()
        await page.getByText('First paragraph.', { exact: false }).waitFor()
        await preparing.waitFor({ state: 'hidden' })
        await shot('recovered')
        assert.equal(retryRequests, 1, 'polling must not repeat explicit retry admission')
      }
    }
    assert.ok(reads > 10)
    await checkWorkbookProgress(page, ADMIN_URL)
    assert.deepEqual(errors, [])
    await context.close()
  }
  console.log(`Documents readable preview journey passed: ${evidence}`)
} finally { await browser.close(); await stopProcess(server) }
