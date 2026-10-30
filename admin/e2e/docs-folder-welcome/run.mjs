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
      const { documentFixture: state } = await installDocumentFixtures(context, { readOnly, projectDocuments: true })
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
        await route.fulfill({ status: 400, json: { error: { code: 'INVALID_SPREADSHEET', message: 'Invalid file' } } })
      })
      const page = await context.newPage()
      lastPage = page
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(120_000)
      const errors = []
      page.on('pageerror', error => { errors.push(String(error)); console.error(error) })
      page.on('console', message => { if (message.type() === 'error') console.error(message.text()) })
      const path = `/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`
      await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
      const welcome = page.getByTestId('finder-folder-welcome').filter({ visible: true })
      await welcome.getByRole('heading', { name: 'Laundry', exact: true }).waitFor()
      await page.screenshot({ path: resolve(output, `${width}-${readOnly ? 'read-only' : 'writable'}.png`), fullPage: true })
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
        const chooser = page.waitForEvent('filechooser')
        await welcome.getByRole('button', { name: 'Choose files', exact: true }).click()
        await (await chooser).setFiles([
          { name: 'Brief.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7 fixture') },
          { name: 'Budget.xls', mimeType: 'application/vnd.ms-excel', buffer: Buffer.from('fixture') },
        ])
        await page.waitForFunction(() => document.querySelectorAll('[data-upload-state="done"]').length >= 2)
        assert.deepEqual(writes, [{ parent: nestedId, filename: 'Brief.pdf' }, { parent: nestedId, filename: 'Budget.xls' }])
        // Reload with an empty folder on a phone, where uploaded rows replace the welcome.
        if (width < 1024) {
          state.listedPages.splice(2)
          await page.reload({ waitUntil: 'domcontentloaded' })
          await welcome.waitFor()
        }
        await welcome.getByRole('button', { name: 'Import an editable spreadsheet', exact: true }).click()
        const dialog = page.getByRole('dialog')
        await dialog.waitFor()
        const imported = page.waitForResponse(response => response.url().includes('/spreadsheets/import'))
        await dialog.locator('input[type=file]').setInputFiles({
          name: 'Table.csv', mimeType: 'text/csv', buffer: Buffer.from('Item,Cost\nPaper,10'),
        })
        await imported
        assert.deepEqual(imports, [nestedId])
        await page.keyboard.press('Escape')
        if (width >= 1024) {
          const transfer = await page.evaluateHandle(() => {
            const data = new DataTransfer()
            data.items.add(new File(['drop'], 'Dropped.pdf', { type: 'application/pdf' }))
            return data
          })
          const landing = page.getByTestId('finder-folder-landing')
          await landing.dispatchEvent('dragenter', { dataTransfer: transfer })
          await landing.dispatchEvent('dragover', { dataTransfer: transfer })
          await page.screenshot({ path: resolve(output, '1280-drop.png'), fullPage: true })
          await landing.dispatchEvent('drop', { dataTransfer: transfer })
          await page.waitForFunction(() => [...document.querySelectorAll('[data-upload-state="done"]')]
            .some(row => row.textContent.includes('Dropped.pdf')))
          assert.deepEqual(writes[2], { parent: nestedId, filename: 'Dropped.pdf' })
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
  if (lastPage && !lastPage.isClosed()) {
    await lastPage.screenshot({ path: resolve(output, 'failure.png'), fullPage: true })
    console.error((await lastPage.locator('body').innerText()).slice(0, 3500))
  }
  throw error
} finally {
  await browser?.close()
  await stopProcess(server)
}
