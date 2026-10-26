import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, plainId, spaceId, folderId, nestedId } from '../document-reader/fixtures.mjs'

const artifacts = process.env.KNOWLEDGE_MARKDOWN_SCREENSHOTS ?? resolve('e2e/screenshots/markdown-layout')
const baseline = process.env.KNOWLEDGE_MARKDOWN_BASELINE === '1'
const sourceText = '# Fictional café simulation\n\n' + Array.from({ length: 70 }, (_, index) =>
  `## Step ${index + 1}\n\nDraft a relevant question and record the simulated reply. No messages are sent.\n`).join('\n')
const measurements = []
await mkdir(artifacts, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'), 'Own hot-reload admin is ready')
  browser = await launchBrowser()
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const fixture = await installDocumentFixtures(context)
    const file = fixture.documentFixture.listedPages.find(item => item.id === plainId)
    Object.assign(file, { title: 'simulation.md', kind: 'file' })
    Object.assign(file.latestVersion, { attachmentId: plainId,
      sourceContentHash: createHash('sha256').update(sourceText).digest('hex') })
    let source = sourceText
    let mode = 'ready'
    let releaseRead
    let releaseSave
    let readStarted
    let saveStarted
    const reading = new Promise(resolveRead => { readStarted = resolveRead })
    const saving = new Promise(resolveSave => { saveStarted = resolveSave })
    await context.route(`**/api/knowledge-base/pages/${plainId}/versions/*/download`, async route => {
      if (mode === 'loading') await new Promise(resolveRead => { releaseRead = resolveRead; readStarted() })
      if (mode === 'load-error') return route.fulfill({ status: 503, body: 'Unavailable' })
      if (mode === 'too-large') return route.fulfill({ status: 200, contentType: 'text/markdown',
        body: 'x'.repeat(5 * 1024 * 1024 + 1) })
      return route.fulfill({ status: 200, contentType: 'text/markdown', body: source })
    })
    await context.route(`**/api/knowledge-base/pages/${plainId}/file-version`, async (route, request) => {
      if (mode === 'saving') await new Promise(resolveSave => { releaseSave = resolveSave; saveStarted() })
      if (mode === 'save-error' || mode === 'conflict') {
        return route.fulfill({ status: mode === 'conflict' ? 409 : 503, contentType: 'application/json',
          body: JSON.stringify({ error: { code: mode === 'conflict'
            ? 'KNOWLEDGE_FILE_VERSION_CONFLICT' : 'UNAVAILABLE', message: 'Fixture refusal' } }) })
      }
      const multipart = request.postDataBuffer().toString('utf8')
      const boundary = request.headers()['content-type'].split('boundary=')[1]
      const part = multipart.split(`--${boundary}`).find(value => value.includes('filename='))
      source = part.slice(part.indexOf('\r\n\r\n') + 4).replace(/\r\n$/, '')
      Object.assign(file.latestVersion, { id: randomUUID(), body: source,
        sourceContentHash: createHash('sha256').update(source).digest('hex') })
      return route.fulfill({ status: 200, contentType: 'application/json',
        body: JSON.stringify({ data: file.latestVersion }) })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const shot = name => page.screenshot({ path: resolve(artifacts, `${name}-${width}.png`), animations: 'disabled' })
    const dialog = page.getByRole('dialog', { name: 'Edit Markdown', exact: true })
    const editor = page.getByRole('textbox', { name: 'Markdown source', exact: true })
    const open = async nextMode => {
      mode = nextMode
      await page.getByRole('button', { name: 'Edit text file', exact: true }).click()
      await dialog.waitFor()
    }
    const close = async () => {
      await dialog.getByRole('button', { name: 'Close', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
    }
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}/${plainId}`)
      await page.getByTestId('markdown-file-preview').waitFor()
      await shot('01-document')
      await open('loading')
      await dialog.getByText('Loading Markdown…', { exact: true }).waitFor()
      await reading
      await shot('02-loading')
      mode = 'ready'
      releaseRead()
      await editor.waitFor()
      assert.equal(await editor.inputValue(), sourceText)
      const geometry = await dialog.evaluate(element => {
        const box = element.getBoundingClientRect()
        const field = element.querySelector('textarea')
        const text = field.getBoundingClientRect()
        const done = [...element.querySelectorAll('button')].find(button => button.textContent.trim() === 'Done')
        const action = done.getBoundingClientRect()
        return { dialog: { x: box.x, y: box.y, width: box.width, height: box.height },
          field: { x: text.x, y: text.y, width: text.width, height: text.height },
          doneBottom: action.bottom, scrollHeight: field.scrollHeight, clientHeight: field.clientHeight,
          viewport: { width: innerWidth, height: innerHeight } }
      })
      measurements.push({ width, baseline, ...geometry })
      if (!baseline) {
        assert.ok(geometry.dialog.x >= 15 && geometry.dialog.y >= 15, 'Popup keeps visible outer margins')
        assert.ok(geometry.dialog.width >= width - 34 && geometry.dialog.height >= 866,
          'Popup uses the available viewport rather than a small centred card')
        assert.ok(geometry.field.height >= 650, 'Source gets the available height')
        assert.ok(geometry.field.width >= width - 90, 'Source uses the available dialog width')
        assert.ok(geometry.doneBottom <= 884, 'Done stays inside the popup')
      }
      assert.ok(geometry.scrollHeight > geometry.clientHeight, 'Long source scrolls inside the text field')
      await shot('03-editor')
      await close()
      await open('load-error')
      await dialog.getByText('Markdown could not be loaded.', { exact: true }).waitFor()
      await shot('04-load-error')
      await close()
      await open('too-large')
      await editor.waitFor({ state: 'hidden' })
      await dialog.getByText(/too large/).waitFor()
      await shot('05-too-large')
      await close()
      await open('ready')
      await editor.waitFor()
      mode = 'saving'
      await editor.fill(sourceText + '\nA saved document-only revision.\n')
      await editor.blur()
      await dialog.getByText('Saving…', { exact: true }).waitFor()
      await saving
      await shot('06-saving')
      mode = 'ready'
      releaseSave()
      await dialog.getByText('Saved', { exact: true }).waitFor()
      assert.equal(source, sourceText + '\nA saved document-only revision.\n', 'Fixture retains the exact saved source')
      await shot('07-saved')
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.getByTestId('markdown-file-preview').getByText('A saved document-only revision.').waitFor()
      await shot('08-document-saved')
      await open('ready')
      await editor.waitFor()
      assert.ok((await editor.inputValue()).endsWith('A saved document-only revision.\n'), 'Saved source reopens exactly')
      mode = 'save-error'
      await editor.fill(source + '\nUnsaved test text.\n')
      await editor.blur()
      await dialog.getByRole('button', { name: 'Retry', exact: true }).waitFor()
      await shot('09-save-error')
      mode = 'ready'
      await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
      await dialog.getByText('Saved', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await open('ready')
      await editor.waitFor()
      mode = 'conflict'
      source = '# A newer saved version\n\nAnother person changed this document.\n'
      Object.assign(file.latestVersion, { id: '00000000-0000-4000-8000-000000000201', body: source })
      await editor.fill('A stale draft')
      await editor.blur()
      await dialog.getByText('Updated by someone else just now', { exact: true }).waitFor()
      await page.waitForFunction(expected =>
        document.querySelector('textarea[aria-label="Markdown source"]')?.value === expected, source)
      await shot('10-conflict')
      mode = 'ready'
      await close()
      assert.deepEqual(errors, [])
      console.log(`Markdown layout ${width}px passed${baseline ? ' (baseline capture)' : ''}`)
    } catch (error) {
      await shot('failure')
      console.error(await page.locator('[role=dialog]').allTextContents())
      throw error
    } finally {
      releaseRead?.()
      releaseSave?.()
      await context.close()
    }
  }
  await writeFile(resolve(artifacts, 'measurements.json'), JSON.stringify(measurements, null, 2))
} finally {
  await browser?.close()
  await stopProcess(server)
}
