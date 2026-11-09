import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { KnowledgeDirectoryPageSchema } from '@nessie/schemas'
import JSZip from 'jszip'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, spaceId, folderId, nestedId, plainId, htmlId, projectId,
  archiveId, reportId, markdown, documentListing } from '../document-reader/fixtures.mjs'

const output = process.env.DOCUMENTS_BULK_EVIDENCE_DIR
if (!output) throw new Error('Set DOCUMENTS_BULK_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of (process.env.DOCUMENTS_BULK_WIDTH ? [Number(process.env.DOCUMENTS_BULK_WIDTH)] : [1280, 390])) {
    for (const view of width === 390 ? ['columns', 'project'] : ['columns', 'list', 'tree', 'project']) {
      const context = await browser.newContext({ viewport: { width, height: 900 },
        hasTouch: width === 390, acceptDownloads: true })
      const { documentFixture } = await installDocumentFixtures(context, { includeArchive: true,
        projectDocuments: view === 'project' })
      // Writers must receive the displayed latest upload, even if an older version is published.
      const upload = documentFixture.listedPages.find(page => page.id === archiveId)
      upload.publishedVersion = { ...upload.latestVersion, id: '00000000-0000-4000-8000-000000000199' }
      upload.publishedVersionId = upload.publishedVersion.id
      const deletes = []
      const moves = []
      let refuseDelete = true
      let refuseMove = true
      let downloads = 0
      let refuseDownload = false
      await context.route(`**/api/knowledge-base/pages/${archiveId}/versions/${archiveId}/download`, route => {
        assert.ok(route.request().headers().authorization)
        return route.fulfill(refuseDownload ? { status: 403, body: 'Refused' }
          : { contentType: 'application/octet-stream', body: 'original upload bytes' })
      })
      await context.route('**/api/knowledge-base/pages/*', async route => {
        if (route.request().method() !== 'DELETE') return route.fallback()
        const id = new URL(route.request().url()).pathname.split('/').at(-1)
        deletes.push(id)
        if (id === archiveId && refuseDelete) {
          refuseDelete = false
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        }
        const index = documentFixture.listedPages.findIndex(page => page.id === id)
        const [page] = documentFixture.listedPages.splice(index, 1)
        await route.fulfill({ json: { data: { ...page, status: 'archived' } } })
      })
      await context.route('**/api/knowledge-base/pages/*/move', async route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-2)
        const body = route.request().postDataJSON()
        moves.push({ id, parentPageId: body.parentPageId })
        if (id === htmlId && refuseMove) {
          refuseMove = false
          return route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        }
        const page = documentFixture.listedPages.find(page => page.id === id)
        page.parentPageId = body.parentPageId
        page.revision++
        await route.fulfill({ json: { data: page } })
      })
      await context.route('**/api/knowledge-base/directory/pages/*', route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-1)
        const row = documentFixture.listedPages.find(page => page.id === id)
        if (!row) return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Deleted' } } })
        const parentPath = []
        let parent = row.parentPageId
        while (parent) {
          const folder = documentFixture.listedPages.find(page => page.id === parent)
          parentPath.unshift({ id: folder.id, title: folder.title })
          parent = folder.parentPageId
        }
        return route.fulfill({ json: { data: KnowledgeDirectoryPageSchema.parse({
          page: documentListing([row])[0], shared: null, listInSpace: true,
          home: { spaceId, spaceName: documentFixture.visibleSpace.name, rootKind: view === 'project' ? 'project' : 'personal',
            projectId, projectName: 'Hotel operations', ownerAgentId: null, parentPath },
        }) } })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(30_000)
      const errors = []
      page.on('download', () => { downloads++ })
      page.on('pageerror', error => errors.push(String(error)))
      const base = view === 'project' ? `/projects/${projectId}/docs/spaces/${spaceId}`
        : `/knowledge-base/spaces/${spaceId}`
      await page.goto(`${ADMIN_URL}${base}/items/${folderId}/${nestedId}?view=${view === 'project' ? 'tree' : view}`)
      const openSelection = async () => {
        const surface = width === 390 ? page.locator('[data-phone-navigation-layer="current"]') : page
        const select = surface.getByRole('button', { name: 'Select documents', exact: true })
        if (!await select.isVisible()) {
          await surface.getByRole('button', { name: 'More page actions', exact: true }).filter({ visible: true }).last().click()
          await page.screenshot({ path: resolve(output, `${width}-${view}-menu.png`), animations: 'disabled' })
          await page.getByRole('menuitem', { name: 'Select documents' }).click().catch(async error => {
            console.error(await page.locator('body').innerText()); throw error
          })
        } else await select.click()
        const dialog = page.getByRole('dialog', { name: 'Select items in Laundry', exact: true })
        await dialog.waitFor({ state: 'visible' })
        return dialog
      }
      await page.getByText('Laundry', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 })
      const pagesBefore = context.pages().length
      await page.locator(`[data-finder-row="${archiveId}"]:visible`).last().click({ button: 'right' })
      await page.screenshot({ path: resolve(output, `${width}-${view}-single-menu.png`), animations: 'disabled' })
      const [original] = await Promise.all([
        page.waitForEvent('download'), page.getByRole('menuitem', { name: /^Download/ }).click(),
      ])
      assert.equal(original.suggestedFilename(), 'Photos.tar.gz')
      assert.equal(await readFile(await original.path(), 'utf8'), 'original upload bytes')
      assert.equal(context.pages().length, pagesBefore, 'single Download must not open an unauthenticated window')
      let dialog = await openSelection()
      assert.equal(await dialog.getByRole('button', { name: 'Download ZIP', exact: true }).isDisabled(), true)
      await dialog.getByRole('checkbox', { name: 'Select all', exact: true }).check()
      assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 5)
      await dialog.getByRole('checkbox', { name: 'Select all', exact: true }).uncheck()
      await dialog.getByRole('checkbox', { name: 'Markdown notes', exact: true }).check()
      await dialog.getByRole('checkbox', { name: 'Rich text notes', exact: true }).check()
      await dialog.getByRole('checkbox', { name: 'Photos.tar.gz', exact: true }).check()
      await page.screenshot({ path: resolve(output, `${width}-${view}-selection.png`), animations: 'disabled' })
      const downloaded = page.waitForEvent('download')
      await dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()
      const download = await downloaded
      const zip = await JSZip.loadAsync(await readFile(await download.path()))
      assert.equal(await zip.file('Markdown notes.md').async('string'), markdown)
      assert.equal(await zip.file('Rich text notes.html').async('string'), '<h2>Rich text section</h2><p><strong>Legacy</strong> document.</p>')
      assert.equal(await zip.file('Photos.tar.gz').async('string'), 'original upload bytes')
      assert.equal(Object.keys(zip.files).length, 3)
      await dialog.getByRole('button', { name: 'Download ZIP', exact: true }).waitFor()
      refuseDownload = true
      await dialog.getByRole('button', { name: 'Download ZIP', exact: true }).click()
      await page.getByText('Could not download the selection', { exact: true }).waitFor()
      assert.equal(downloads, 2, 'refused reads must not emit a partial ZIP')
      await dialog.getByRole('checkbox', { name: 'Photos.tar.gz', exact: true }).uncheck()
      await dialog.getByRole('button', { name: 'Move to…', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).last().click()
      await dialog.waitFor({ state: 'visible' })
      assert.equal(await dialog.getByRole('checkbox', { checked: true }).count(), 2)
      await dialog.getByRole('button', { name: 'Move to…', exact: true }).click()
      // The picker names root folders as the Documents menu does: a project by its name.
      await page.getByRole('dialog').getByText(view === 'project' ? 'Hotel operations' : 'My Documents', { exact: true }).first().click()
      await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click()
      await page.getByRole('dialog').getByText('Moved: 1. Retry applies only to the remaining items.').waitFor()
      await page.getByRole('dialog').getByRole('button', { name: 'OK', exact: true }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Move', exact: true }).click()
      await dialog.waitFor({ state: 'visible' })
      assert.deepEqual(moves.map(move => move.id), [plainId, htmlId, htmlId])
      assert.ok(moves.every(move => move.parentPageId === null))
      assert.ok(page.url().includes(`/items/${folderId}/${nestedId}`))
      await dialog.getByRole('checkbox', { name: 'Select all', exact: true }).check()
      await dialog.getByRole('button', { name: /Delete/ }).click()
      assert.deepEqual(deletes, [])
      await page.screenshot({ path: resolve(output, `${width}-${view}-delete.png`), animations: 'disabled' })
      // Several items ask twice; a retry stays on the question already answered.
      await page.getByRole('dialog', { name: 'Delete 2 items?' })
        .getByRole('button', { name: 'Yes, continue', exact: true }).click()
      assert.deepEqual(deletes, [])
      const confirm = page.getByRole('dialog', { name: 'Are you really, really sure?' })
      await confirm.getByRole('button', { name: 'Yes, delete everything', exact: true }).click()
      await confirm.getByText(/Some items could not be deleted/).waitFor()
      assert.deepEqual(deletes, [reportId, archiveId])
      await confirm.getByRole('button', { name: 'Yes, delete everything', exact: true }).click()
      await dialog.waitFor({ state: 'visible' })
      assert.ok(page.url().includes(`/items/${folderId}/${nestedId}`))
      assert.deepEqual(deletes, [reportId, archiveId, archiveId])
      assert.deepEqual(errors, [])
      console.log(`PASS ${width} ${view}: checkbox selection, exact ZIP bytes, failure, move, confirmed delete with partial-failure retry`)
      await context.close()
    }
  }
  const readOnlyContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true })
  const { documentFixture: readerFixture } = await installDocumentFixtures(readOnlyContext,
    { includeArchive: true, readOnly: true })
  const packageId = '00000000-0000-4000-8000-000000000198'
  readerFixture.listedPages.push({ ...readerFixture.listedPages.find(page => page.id === plainId),
    id: packageId, kind: 'package', title: 'Room layout' })
  const wireframeBytes = await new JSZip().file('manifest.json', '{"type":"wireframe"}').generateAsync({ type: 'nodebuffer' })
  await readOnlyContext.route(`**/api/knowledge-base/pages/${packageId}/package/download`, route => {
    assert.ok(route.request().headers().authorization)
    return route.fulfill({ contentType: 'application/zip', body: wireframeBytes })
  })
  await readOnlyContext.route(`**/api/knowledge-base/pages/${archiveId}/versions/${archiveId}/download`,
    route => route.fulfill({ body: 'original upload bytes' }))
  const readOnlyPage = await readOnlyContext.newPage()
  await readOnlyPage.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}/items/${folderId}?view=columns`)
  await readOnlyPage.getByRole('button', { name: 'Select documents', exact: true }).click()
  const picker = readOnlyPage.getByRole('dialog', { name: 'Select items in Hotel operations' })
  assert.equal(await picker.getByRole('button', { name: 'Move to…', exact: true }).count(), 0)
  assert.equal(await picker.getByRole('button', { name: /Delete/ }).count(), 0)
  await picker.getByRole('checkbox', { name: 'Laundry', exact: true }).check()
  const folderDownload = readOnlyPage.waitForEvent('download')
  await picker.getByRole('button', { name: 'Download ZIP', exact: true }).click()
  const folderZip = await JSZip.loadAsync(await readFile(await (await folderDownload).path()))
  assert.equal(await folderZip.file('Laundry/Markdown notes.md').async('string'), markdown)
  assert.equal(await folderZip.file('Laundry/Photos.tar.gz').async('string'), 'original upload bytes')
  assert.deepEqual(await folderZip.file('Laundry/Room layout.wf.zip').async('nodebuffer'), wireframeBytes)
  assert.equal(Object.keys(folderZip.files).length, 6)
  await readOnlyPage.screenshot({ path: resolve(output, '1280-readonly-folder.png'), animations: 'disabled' })
  await readOnlyContext.close()
  console.log('PASS read-only folder: descendant ZIP, no move/delete actions')
} finally {
  await browser.close()
  await stopProcess(server)
}
