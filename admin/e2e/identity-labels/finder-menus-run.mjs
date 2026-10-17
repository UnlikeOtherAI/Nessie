import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { KnowledgeItemInfoSchema } from '@nessie/schemas'
import { folderId, installDocumentFixtures, projectId, spaceId } from '../document-reader/fixtures.mjs'

/** Exercise the real Finder controller and extracted dialogs through physical menu actions. */
export const runFinderMenuProofs = async ({ browser, adminUrl, shots }) => {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    const fixture = await installDocumentFixtures(context)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors = []
    const writes = []
    page.on('pageerror', error => errors.push(String(error)))
    page.on('request', request => {
      if (['DELETE', 'PATCH'].includes(request.method())) writes.push(request.url())
    })
    const info = KnowledgeItemInfoSchema.parse({
      id: folderId, target: 'page', kind: 'folder', title: 'Hotel operations', mime: null,
      sizeBytes: '1000', storageBytes: '1000', retainedVersions: 0,
      counts: { folders: 1, documents: 3, files: 0, spreadsheets: 0 }, truncated: false,
      indexing: { indexed: 3, pending: 0, notIndexed: 0 }, createdBy: fixture.ids.user,
      createdAt: '2026-10-08T12:00:00.000Z', updatedAt: '2026-10-08T12:00:00.000Z',
      home: { spaceId, spaceName: 'My Documents', rootKind: 'personal', projectId,
        projectName: 'Hotel operations', ownerAgentId: null, parentPath: [] },
      access: { mode: 'personal', shareCount: 0, canShare: true }, taskId: null,
    })
    await context.route(`**/api/knowledge-base/pages/${folderId}/info`, route =>
      route.fulfill({ status: 200, json: { data: info } }))
    try {
      await page.goto(`${adminUrl}/knowledge-base/spaces/${spaceId}?view=list`)
      const current = page.locator('[data-phone-navigation-layer="current"]')
      const row = current.locator(`[data-finder-row="${folderId}"]`).first()
      await row.waitFor()
      console.log(`Finder ${width}px row targets:`, await current.locator(`[data-finder-row="${folderId}"]`)
        .evaluateAll(nodes => nodes.map(node => ({ tag: node.tagName, role: node.getAttribute('role'),
          text: node.textContent, classes: node.className }))))
      const openMenu = async () => {
        await row.click({ button: 'right' })
        await page.getByRole('menu').waitFor()
      }
      await openMenu()
      await page.getByRole('menuitem').filter({ has: page.getByText('Get Info', { exact: true }) }).click()
      const dialog = page.getByRole('dialog', { name: 'Hotel operations', exact: true })
      await dialog.getByText('3 documents', { exact: false }).waitFor()
      await dialog.getByRole('button', { name: 'Done', exact: true }).waitFor()
      assert.equal(await dialog.evaluate(node => node.scrollWidth > node.clientWidth), false)
      await page.screenshot({ path: join(shots, `finder-get-info-${width}.png`) })
      await dialog.getByRole('button', { name: 'Done', exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      await openMenu()
      await page.getByRole('menuitem', { name: 'Delete', exact: true }).click()
      const confirmation = page.getByRole('dialog', { name: 'Delete “Hotel operations”?', exact: true })
      await confirmation.waitFor()
      assert.equal(await confirmation.evaluate(node => node.scrollWidth > node.clientWidth), false)
      await page.screenshot({ path: join(shots, `finder-delete-confirm-${width}.png`) })
      await confirmation.getByRole('button', { name: 'Cancel', exact: true }).click()
      await confirmation.waitFor({ state: 'hidden' })
      await row.waitFor()
      assert.equal(writes.filter(url => url.includes('/api/knowledge-base/pages/')).length, 0,
        'opening and cancelling a Finder dialog never mutates its document')
      assert.deepEqual(errors, [])
      console.log(`Finder physical menu/Get Info/delete cancellation passed at ${width}px`)
    } catch (error) {
      await page.screenshot({ path: join(shots, `finder-failure-${width}.png`), fullPage: true })
      await writeFile(join(shots, `finder-failure-${width}.html`), await page.content())
      console.error(`Finder ${width}px failure:`, { errors, url: page.url(),
        focused: await page.evaluate(() => document.activeElement?.outerHTML) })
      throw error
    } finally {
      await context.close()
    }
  }
}
