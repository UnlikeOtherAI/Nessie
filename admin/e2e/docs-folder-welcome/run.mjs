import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, documentListing, spaceId, folderId, nestedId, projectId } from '../document-reader/fixtures.mjs'

const output = process.env.DOCS_FOLDER_EVIDENCE_DIR
assert.ok(output, 'Set DOCS_FOLDER_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
let browser
let lastPage
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  for (const width of [390, 1280]) {
    for (const readOnly of [false, true]) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
      await context.route('https://unlikeotherai.com/_metrics/**', route => route.fulfill({ status: 204 }))
      const { documentFixture: state, ids } = await installDocumentFixtures(context,
        { readOnly, projectDocuments: true })
      // Desktop also proves a populated folder gets useful next steps. Phone keeps its file list.
      if (width < 1024) state.listedPages.splice(2)
      await context.route('**/api/knowledge-base/directory/pages/*', async route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-1)
        const row = state.listedPages.find(page => page.id === id)
        assert.ok(row)
        await route.fulfill({ json: { data: { page: documentListing([row])[0], listInSpace: true, shared: null,
          home: { spaceId, spaceName: state.visibleSpace.name, rootKind: 'project', projectId,
            projectName: 'Hotel operations', ownerAgentId: null,
            parentPath: [{ id: folderId, title: 'Hotel operations' }, { id: nestedId, title: 'Laundry' }] } } } })
      })
      const writes = []
      await context.route('**/api/knowledge-base/spaces/*/files*', async route => {
        const url = new URL(route.request().url())
        const filename = /filename="([^"]+)"/.exec(route.request().postData() ?? '')?.[1]
        writes.push({ parent: url.searchParams.get('parentPageId'), filename })
        const page = { ...state.listedPages[0], id: `00000000-0000-4000-8000-${String(200 + writes.length).padStart(12, '0')}`,
          kind: 'file', title: filename, parentPageId: nestedId, latestVersion: null, metadata: {} }
        state.listedPages.push(page)
        await route.fulfill({ json: { data: page } })
      })
      const imports = []
      await context.route('**/api/knowledge-base/spaces/*/spreadsheets/import*', async route => {
        imports.push(new URL(route.request().url()).searchParams.get('parentPageId'))
        const page = { ...state.listedPages[0], id: `00000000-0000-4000-8000-${String(300 + imports.length).padStart(12, '0')}`,
          kind: 'spreadsheet', title: 'Imported table', parentPageId: nestedId, latestVersion: null, metadata: {} }
        state.listedPages.push(page)
        await route.fulfill({ json: { data: { page, warnings: [{ kind: 'chart', detail: 'A chart could not be imported.' }] } } })
      })
      await context.route('**/api/knowledge-base/pages/*/spreadsheet', route => {
        const pageId = new URL(route.request().url()).pathname.split('/').at(-2)
        return route.fulfill({ json: { data: { pageId, title: 'Imported table', revision: 1,
          engineVersion: '0.8.3', headSeq: 1, snapshot: { seq: 1, bytes: 'AQ==' }, batches: [], sheets: [],
          viewer: { canWrite: true, actor: { id: ids.user, type: 'user', displayName: 'Alex', color: '#2563eb' } } } } })
      })
      const page = await context.newPage()
      lastPage = page
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(120_000)
      const errors = []
      page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
      page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
      const path = `/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`
      await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'commit' })
      const welcome = page.getByTestId('finder-folder-welcome').filter({ visible: true })
      await welcome.getByRole('heading', { name: width < 1024 ? 'No files yet' : 'Laundry', exact: true })
        .waitFor({ timeout: 180_000 })
      await page.screenshot({ path: resolve(output, `${width}-${readOnly ? 'read-only' : 'writable'}.png`), fullPage: true })
      if (width >= 1024) {
        assert.equal(await welcome.getByRole('heading', { name: 'No files yet', exact: true }).count(), 0)
        state.listedPages.splice(2)
        await page.reload({ waitUntil: 'domcontentloaded' })
        await welcome.getByRole('heading', { name: 'No files yet', exact: true }).waitFor()
        await page.screenshot({ path: resolve(output, `1280-empty-${readOnly ? 'read-only' : 'writable'}.png`), fullPage: true })
      }
      const artwork = welcome.locator('[data-folder-illustration]')
      await artwork.evaluate(image => image.decode())
      assert.ok(await artwork.evaluate(image => image.complete && image.naturalWidth > 0), 'supplied illustration loaded')
      const frame = welcome.locator('.admin-empty-state')
      assert.equal(await frame.count(), 1, 'one frame contains artwork, copy and upload action')
      assert.equal(await frame.evaluate(element => getComputedStyle(element).borderStyle), readOnly ? 'solid' : 'dashed')
      if (width >= 1024 && !readOnly) {
        const theme = await page.evaluate(() => document.documentElement.dataset.theme)
        await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
        await page.waitForFunction(() => {
          const element = document.querySelector('[data-testid="finder-folder-welcome"] .admin-empty-state')
          return element && getComputedStyle(element).backgroundColor === 'rgb(17, 24, 39)'
        })
        await page.screenshot({ path: resolve(output, '1280-empty-dark.png'), fullPage: true, animations: 'disabled' })
        await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
        await page.setViewportSize({ width, height: 600 })
        const landingBounds = await page.getByTestId('finder-folder-landing').boundingBox()
        const welcomeBounds = await welcome.boundingBox()
        assert.ok(welcomeBounds.y >= landingBounds.y, 'short screens keep the top of the welcome reachable')
        const frameBounds = await frame.boundingBox()
        assert.ok(frameBounds.y + frameBounds.height <= landingBounds.y + landingBounds.height,
          'short screens show the upload button and format help without scrolling')
        await page.screenshot({ path: resolve(output, '1280-short.png'), fullPage: true })
        await page.setViewportSize({ width, height: 900 })
      }
      if (readOnly) {
        assert.equal(await welcome.getByRole('button').count(), 0)
        assert.match(await welcome.innerText(), /cannot add files/)
      } else {
        if (width >= 1024) {
          const menuButton = page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true })
          await menuButton.click()
          const menu = page.getByRole('menu').filter({ visible: true })
          assert.deepEqual(await menu.getByRole('menuitem').allInnerTexts(), ['Folder', 'Document', 'Spreadsheet', 'Upload…'])
          await page.keyboard.press('Escape')
        }
        assert.equal(await welcome.getByRole('button').count(), 4, 'upload and three creation doorways')
        for (const name of ['New folder', 'New document', 'New spreadsheet']) {
          assert.equal(await welcome.getByRole('button', { name, exact: true }).count(), 1)
        }
        await welcome.getByRole('button', { name: 'New folder', exact: true }).click()
        await page.getByRole('textbox', { name: 'Folder name', exact: true }).fill('New folder preview')
        await page.keyboard.press('Escape')
        await welcome.getByRole('button', { name: 'New spreadsheet', exact: true }).click()
        await page.getByTestId('spreadsheet-create-dialog').waitFor()
        await page.keyboard.press('Escape')
        await welcome.getByRole('button', { name: 'New document', exact: true }).click()
        await page.getByPlaceholder('Give this document a title…').filter({ visible: true }).waitFor()
        await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
        await welcome.waitFor()
        if (width < 1024) {
          const transfer = await page.evaluateHandle(() => {
            const data = new DataTransfer()
            data.items.add(new File(['phone drop'], 'Phone.pdf', { type: 'application/pdf' }))
            return data
          })
          const host = welcome.locator('xpath=ancestor::*[contains(@class,"finder-drop-body")]')
          await host.dispatchEvent('dragenter', { dataTransfer: transfer })
          await welcome.getByRole('heading', { name: 'Drop 1 file into Laundry' }).waitFor()
          assert.equal(await page.locator('.border-dashed').filter({ visible: true }).count(), 0, 'no extra drop overlay')
          await page.screenshot({ path: resolve(output, '390-drop.png'), fullPage: true })
          await host.dispatchEvent('dragleave', { dataTransfer: transfer })
        }
        const chooser = page.waitForEvent('filechooser')
        await welcome.getByRole('button', { name: 'Choose files', exact: true }).click()
        await (await chooser).setFiles([
          { name: 'Brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 fixture') },
          { name: 'Budget.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('fixture') },
          { name: 'Table.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Cost\nPaper,10') },
        ])
        await page.waitForFunction(() => document.querySelectorAll('[data-upload-state="done"]').length >= 2)
        assert.deepEqual(writes, [{ parent: nestedId, filename: 'Brief.pdf' }, { parent: nestedId, filename: 'Budget.xls' }])
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        assert.deepEqual(imports, [nestedId])
        await dialog.getByText('A chart could not be imported.', { exact: true }).waitFor()
        await dialog.getByTestId('spreadsheet-import-open').waitFor()
        await dialog.getByRole('heading', { name: 'Spreadsheet imported', exact: true }).waitFor()
        await dialog.getByText('Table.csv', { exact: true }).waitFor()
        assert.equal(await dialog.getByText('Drop or choose a spreadsheet', { exact: true }).count(), 0)
        await page.screenshot({ path: resolve(output, `${width}-import-receipt.png`), fullPage: true })
        await dialog.getByTestId('spreadsheet-import-dialog').getByRole('button', { name: 'Close', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        if (width >= 1024) {
          const transfer = await page.evaluateHandle(() => {
            const data = new DataTransfer()
            data.items.add(new File(['drop'], 'Dropped.pdf', { type: 'application/pdf' }))
            data.items.add(new File(['Item\tCost\nPaper\t10'], 'Dropped.tsv', { type: 'text/tab-separated-values' }))
            return data
          })
          const landing = page.getByTestId('finder-folder-landing')
          await landing.dispatchEvent('dragenter', { dataTransfer: transfer })
          await landing.dispatchEvent('dragover', { dataTransfer: transfer })
          await welcome.getByRole('heading', { name: 'Drop 2 files into Laundry' }).waitFor()
          assert.equal(await page.locator('.border-dashed').filter({ visible: true }).count(), 0, 'no extra drop overlay')
          await page.screenshot({ path: resolve(output, '1280-drop.png'), fullPage: true })
          await landing.dispatchEvent('drop', { dataTransfer: transfer })
          await page.waitForFunction(() => [...document.querySelectorAll('[data-upload-state="done"]')]
            .some(row => row.textContent.includes('Dropped.pdf')))
          assert.deepEqual(writes[2], { parent: nestedId, filename: 'Dropped.pdf' })
          await dialog.waitFor()
          assert.deepEqual(imports, [nestedId, nestedId])
          await dialog.getByTestId('spreadsheet-import-dialog').getByRole('button', { name: 'Close', exact: true }).click()
          await page.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`,
            { waitUntil: 'domcontentloaded' })
          await welcome.getByRole('heading', { name: 'Laundry', exact: true }).waitFor()
          await page.screenshot({ path: resolve(output, '1280-project-docs.png'), fullPage: true })
        }
      }
      assert.deepEqual(errors, [])
      await context.close()
      console.log(`PASS ${width}px ${readOnly ? 'read-only' : 'writable'} folder`)
    }
  }
} catch (error) {
  console.error(server.output().slice(-6000))
  if (lastPage && !lastPage.isClosed()) {
    await lastPage.screenshot({ path: resolve(output, 'failure.png'), fullPage: true })
    console.error((await lastPage.locator('body').innerText()).slice(0, 3500))
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
