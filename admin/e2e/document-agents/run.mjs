import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { resolveAdminPort } from '../../../scripts/dev-ports.mjs'
import { chooseHtmlView, htmlCode, tryButton } from '../knowledge-html/workbench.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const evidence = process.env.DOCUMENT_AGENTS_EVIDENCE_DIR
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set DOCUMENT_AGENTS_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(resolve(root, '..'), resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const sourceOrigin = 'https://document-source.example.test'
const server = await createServer({ configFile: resolve(root, 'vite.config.ts'), root,
  define: { 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(sourceOrigin) },
  server: { host: '127.0.0.1', port: resolveAdminPort(), strictPort: true, hmr: false }, logLevel: 'error' })
const pageId = '78000000-0000-4000-8000-000000000032'
const spaceId = '78000000-0000-4000-8000-000000000031'
let browser
let activePage
const receipts = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  const entry = await fetch(`${origin}/e2e/site-agent-pilot/document-window.html`).then(response => {
    assert.equal(response.status, 200)
    return response.text()
  }).then(html => html.replace('src="./document-window-fixture.tsx"',
    'src="/e2e/site-agent-pilot/document-window-fixture.tsx"'))
  assert.ok(entry.includes('/@vite/client'), 'The journey uses the source server')
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, hasTouch: width === 390 })
    await context.routeWebSocket('**/api/**', socket => socket.onMessage(() => {}))
    const page = await context.newPage()
    activePage = page
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/documents/*/*', route => route.fulfill({ contentType: 'text/html', body: entry }))
    await page.route('**/api/site-agent/installations/**/bootstrap?*', route => route.fulfill({ json: { enabled: false } }))
    await page.route('**/api/v1/knowledge/pages/*/live?*', route =>
      route.fulfill({ contentType: 'text/event-stream', body: '' }))
    let source = Buffer.from('Original document. Čau!', 'utf8')
    let sourceMime = 'text/plain; charset=utf-8'
    let sourceName = 'Original-source.txt'
    const uploads = []
    let conflictNextUpload = false
    await page.route(`**/api/v1/knowledge/pages/${pageId}/versions/*/download*`, route => {
      assert.equal(new URL(route.request().url()).origin, sourceOrigin)
      return route.fulfill({ contentType: sourceMime, headers: {
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(sourceName)}`,
        'access-control-allow-origin': origin,
        'access-control-allow-headers': 'Authorization',
        'access-control-expose-headers': 'Retry-After, Content-Disposition',
      }, body: source })
    })
    await page.route(`**/api/v1/knowledge/pages/${pageId}/file-version`, async route => {
      const request = route.request()
      const body = request.postDataBuffer()
      const boundary = /boundary=(.+)/.exec(request.headers()['content-type'])[1]
      const fileHeader = body.indexOf(Buffer.from('filename="'))
      assert.ok(fileHeader > 0)
      assert.ok(body.toString('utf8').includes(`filename="${sourceName}"`), 'Original filename is preserved')
      const start = body.indexOf(Buffer.from('\r\n\r\n'), fileHeader) + 4
      const end = body.indexOf(Buffer.from(`\r\n--${boundary}`), start)
      assert.ok(end >= start)
      assert.ok(body.toString('utf8', 0, fileHeader).includes('name="baseVersionId"'))
      if (conflictNextUpload) {
        conflictNextUpload = false
        source = Buffer.from('Concurrent edit', 'utf8')
        await page.evaluate(() => window.__documentWindowFixture.saved(crypto.randomUUID()))
        await route.fulfill({ status: 409, json: { error: {
          code: 'KNOWLEDGE_FILE_VERSION_CONFLICT', message: 'The file changed after this editor opened',
        } } })
        return
      }
      source = body.subarray(start, end)
      uploads.push(Buffer.from(source))
      const version = await page.evaluate(() => window.__documentWindowFixture.saved(crypto.randomUUID()))
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ data: version }) })
    })
    const execute = (name, args = {}) => page.evaluate(async ({ name, args }) => {
      const tools = window.__documentWindowFixture.tools
      const observed = await tools.inspect()
      if (observed.status !== 'observed') throw new Error(JSON.stringify(observed))
      const capability = observed.value.capabilities.find(item => item.name === name)
      if (!capability) throw new Error(`Missing ${name}: ${JSON.stringify(observed)}`)
      return tools.execute('page_tool_execute', { ref: capability.ref,
        capabilityFingerprint: observed.value.capabilityFingerprint, arguments: args })
    }, { name, args })
    await page.goto(`${origin}/documents/${spaceId}/${pageId}?documentKind=file`)
    await page.getByText('Original document. Čau!', { exact: true }).waitFor()
    const read = await execute('document_file_read', { encoding: 'utf8' })
    assert.equal(read.value.data, 'Original document. Čau!')
    const edited = 'Edited document. Bonjour!'
    const stage = await execute('document_file_stage', { observation: read.value.observation, offset: 0,
      totalBytes: Buffer.byteLength(edited), encoding: 'utf8', data: edited })
    assert.equal(stage.value.persisted, false)
    assert.equal(uploads.length, 0)
    const saved = await execute('document_file_save', { observation: read.value.observation, upload: stage.value.upload })
    assert.equal(saved.status, 'dispatched', JSON.stringify(saved))
    assert.equal(saved.value.persisted, true, JSON.stringify(saved))
    await page.getByText(edited, { exact: true }).waitFor()
    await page.getByText('Version 2', { exact: true }).waitFor()
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0].toString('utf8'), edited)
    const stale = await execute('document_file_save', { observation: read.value.observation, upload: stage.value.upload })
    assert.equal(stale.value.reason, 'stale_document_observation')
    await page.screenshot({ path: resolve(evidence, `file-edited-${width}.png`), fullPage: true })
    const beforeConflict = await execute('document_file_read', { encoding: 'utf8' })
    const rejectedUpload = await execute('document_file_stage', { observation: beforeConflict.value.observation,
      offset: 0, totalBytes: 9, encoding: 'utf8', data: 'Overwrite' })
    conflictNextUpload = true
    const conflict = await execute('document_file_save', { observation: beforeConflict.value.observation,
      upload: rejectedUpload.value.upload })
    assert.equal(conflict.value.reason, 'document_version_conflict', JSON.stringify(conflict))
    await page.getByText('Concurrent edit', { exact: true }).waitFor()
    const recovered = await execute('document_file_read', { encoding: 'utf8' })
    assert.equal(recovered.value.data, 'Concurrent edit')
    const amended = 'Concurrent edit. Assistant amendment.'
    const recovery = await execute('document_file_stage', { observation: recovered.value.observation, offset: 0,
      totalBytes: Buffer.byteLength(amended), encoding: 'utf8', data: amended })
    assert.equal((await execute('document_file_save', { observation: recovered.value.observation,
      upload: recovery.value.upload })).value.persisted, true)
    await page.getByText(amended, { exact: true }).waitFor()
    source = Buffer.from('<!doctype html><html><head><meta name="author" content="Original author">'
      + '</head><body><h1>Original HTML</h1></body></html>')
    sourceMime = 'text/html'
    sourceName = 'Original.html'
    await page.goto(`${origin}/documents/${spaceId}/${pageId}?documentKind=file&filename=Original.html`)
    const htmlPreview = page.frameLocator('[data-testid="html-file-detail"]')
    await htmlPreview.getByRole('heading', { name: 'Original HTML' }).waitFor()
    // What a person types saves by itself; until it has, the page tools leave the file alone.
    const uploaded = async (test, what) => {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        if (uploads.length && test(uploads.at(-1).toString('utf8'))) {
          // The save has landed once the workbench no longer holds typing back from the page tools.
          await page.waitForFunction(() => !document.querySelector('[data-nessie-document-editing]'))
          return uploads.at(-1).toString('utf8')
        }
        await page.waitForTimeout(100)
      }
      throw new Error(`never uploaded: ${what}`)
    }
    await page.getByRole('button', { name: 'Edit text', exact: true }).click()
    await htmlPreview.locator('h1').fill('Human heading')
    assert.equal((await execute('document_file_read', { encoding: 'utf8' })).value.reason, 'document_edit_in_progress')
    await page.getByRole('button', { name: 'Edit text', exact: true }).click()
    assert.match(await uploaded(text => text.includes('Human heading'), 'the text typed on the page'),
      /content="Original author"/, 'a page edit keeps the head')
    const html = await execute('document_file_read', { encoding: 'utf8' })
    assert.ok(html.value.data, JSON.stringify(html))
    const editedHtml = html.value.data.replace('Human heading', 'Edited HTML')
    const htmlUpload = await execute('document_file_stage', { observation: html.value.observation, offset: 0,
      totalBytes: Buffer.byteLength(editedHtml), encoding: 'utf8', data: editedHtml })
    assert.equal((await execute('document_file_save', { observation: html.value.observation,
      upload: htmlUpload.value.upload })).value.persisted, true)
    await htmlPreview.getByRole('heading', { name: 'Edited HTML' }).waitFor()
    assert.ok(uploads.at(-1).toString('utf8').includes('content="Original author"'))
    await tryButton(page).click()
    const prototype = page.frameLocator('[data-testid="interactive-html-preview"]').frameLocator('iframe')
    await prototype.getByRole('heading', { name: 'Edited HTML' }).waitFor()
    // A phone shows the code or the page, one at a time.
    const phone = width < 1024
    const see = async what => { if (phone) await chooseHtmlView(page, what) }
    await chooseHtmlView(page, phone ? 'code' : 'split')
    const draft = htmlCode(page)
    const prototypeHtml = '<!doctype html><button>Start</button><script>document.querySelector("button").onclick = event => event.target.textContent = "Running"</script>'
    await draft.fill(prototypeHtml)
    assert.equal((await execute('document_file_read', { encoding: 'utf8' })).value.reason, 'document_edit_in_progress')
    await see('preview')
    await prototype.getByRole('button', { name: 'Start' }).click()
    await prototype.getByRole('button', { name: 'Running' }).waitFor()
    await page.screenshot({ path: resolve(evidence, `html-edited-${width}.png`), fullPage: true })
    assert.equal(await prototype.locator('body').evaluate(() => window.origin), 'null')
    await uploaded(text => text === prototypeHtml, 'the code')
    // A save reloads nothing: the running prototype keeps the state it was in,
    // the editor stays open, and the next edit builds on the saved version.
    assert.equal(await prototype.getByRole('button', { name: 'Running' }).count(), 1)
    // Somebody saves first in the same place: what the person typed is kept beside theirs, and goes on top
    // of it only when the person says so.
    await see('code')
    conflictNextUpload = true
    const redrafted = prototypeHtml.replace('Start', 'Draft')
    await draft.fill(redrafted)
    const kept = page.getByTestId('html-workbench').getByRole('textbox', { name: 'Code', exact: true })
    await kept.waitFor()
    assert.equal(await kept.inputValue(), redrafted)
    assert.equal(conflictNextUpload, false, 'the first save met the concurrent version')
    await draft.fill(redrafted)
    await page.getByTestId('html-workbench').getByRole('button', { name: 'Retry', exact: true }).click()
    await uploaded(text => text === redrafted, 'the typing, on top of the concurrent version')
    await see('preview')
    await prototype.getByRole('button', { name: 'Draft' }).waitFor()
    await kept.waitFor({ state: 'hidden' })
    await page.goto(`${origin}/documents/${spaceId}/${pageId}?documentKind=package`)
    await page.getByTestId('wireframe-preview').waitFor()
    const inventory = await execute('document_package_read')
    const path = inventory.value.files.find(path => path.startsWith('content/pages/'))
    const file = await execute('document_package_read', { observation: inventory.value.observation, path })
    assert.ok(file.value.content)
    const updated = await execute('document_package_edit', { observation: file.value.observation,
      operations: [{ type: 'edit_file', path, find: file.value.content,
        replace: file.value.content.replaceAll('Home', 'Bienvenue') }] })
    assert.equal(updated.value.persisted, true, JSON.stringify(updated))
    await page.frameLocator('[data-testid="wireframe-preview"]').getByText('Bienvenue', { exact: true }).first().waitFor()
    await page.screenshot({ path: resolve(evidence, `wireframe-edited-${width}.png`), fullPage: true })
    await page.evaluate(() => window.__documentWindowFixture.retireTeamContent())
    await page.getByTestId('wireframe-preview').waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
    receipts.push({ width, originalFileSavedThroughUpload: true, crossOriginFilenamePreserved: true,
      sourceConflictRefused: true,
      htmlHeadPreserved: true, unsavedHtmlTypingProtected: true,
      concurrentHtmlSaveKeptForThePersonToDecide: true,
      packageEditedThroughOwner: true, actualPreviewUpdated: true, teamRetirementClearedDocument: true })
    await context.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ sourceSha, browser: browser.version(), receipts,
    note: 'Real standalone Documents route and WebMCP registry. Authentication, file persistence and package API are controlled.' }, null, 2))
  console.log('Document source and wireframe WebMCP edits passed on desktop and phone.')
} catch (error) {
  if (activePage && !activePage.isClosed()) {
    console.error((await activePage.locator('body').innerText()).slice(0, 4000))
    await activePage.screenshot({ path: resolve(evidence, 'failure.png'), fullPage: true })
  }
  throw error
} finally { await browser?.close(); await server.close() }
