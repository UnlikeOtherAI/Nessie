import assert from 'node:assert/strict'
import { agentId, installDocumentFixtures, otherSpaceId, spaceId } from '../document-reader/fixtures.mjs'

/** Tree supplies its own row gestures. Exercise Browse and its Agents listing
 * separately so a working sidebar cannot mask an unwired column. */
export async function checkRootMenus(browser, origin, width, view) {
  const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
  try {
    const { documentFixture } = await installDocumentFixtures(context)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const target = width === 390 ? '' : `/spaces/${spaceId}`
    await page.goto(`${origin}/knowledge-base${target}?view=${view}`)
    const surface = width === 390 ? page.locator('[data-phone-navigation-layer="current"]') : page
    const browse = surface.getByRole('listbox', { name: 'Browse', exact: true })
    const personal = browse.locator(`[data-finder-row="${spaceId}"]`)
    const space = browse.locator(`[data-finder-row="${otherSpaceId}"]`)
    const menu = page.getByRole('menu', { name: 'Actions for this folder', exact: true })
    const dismiss = async () => {
      await page.keyboard.press('Escape')
      await menu.waitFor({ state: 'hidden' })
    }
    await personal.waitFor({ timeout: 90_000 })
    const initial = page.url()
    await personal.click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Share', exact: true }).waitFor()
    assert.equal(await menu.getByRole('menuitem', { name: /Delete|Rename/ }).count(), 0)
    await dismiss()
    await space.press('Shift+F10')
    await menu.getByRole('menuitem', { name: 'Sharing & settings…', exact: true }).waitFor()
    assert.equal(await menu.getByRole('menuitem', { name: 'Delete', exact: true }).count(), 1)
    await dismiss()
    assert.equal(page.url(), initial)

    // An empty-space refresh must reread the root, even when no virtual list is open.
    const background = surface.locator('[data-nessie-site-agent-context-only]').filter({
      has: page.getByRole('listbox', { name: 'Browse', exact: true }),
    })
    const rect = await background.boundingBox()
    assert.ok(rect)
    await background.click({ button: 'right', position: { x: 12, y: rect.height - 12 } })
    const rootMenu = page.getByRole('menu', { name: 'Actions for Documents', exact: true })
    await rootMenu.getByRole('menuitem', { name: 'New space…', exact: true }).waitFor()
    documentFixture.otherSpace.name = 'Updated shared documents'
    const read = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/knowledge/root')
    await rootMenu.getByRole('menuitem', { name: 'Refresh', exact: true }).click()
    assert.equal((await read).status(), 200)
    await space.getByText('Updated shared documents', { exact: true }).waitFor()
    assert.equal(page.url(), initial)

    await browse.locator('[data-finder-row="virtual:agents"]').click()
    const agents = surface.getByRole('listbox', { name: 'Agents', exact: true })
    await agents.locator(`[data-finder-row="${agentId}"]`).click({ button: 'right' })
    await menu.getByRole('menuitem', { name: 'Open agent', exact: true }).waitFor()
    assert.equal(await menu.getByRole('menuitem', { name: /Delete|Rename/ }).count(), 0)
    await dismiss()
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}
