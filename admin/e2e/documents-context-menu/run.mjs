// Documents' right-click menu, Move to… and Delete, driven headless over the
// synthetic document fixtures (docs/testing/documents-context-menu.md).
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { KnowledgeItemInfoSchema } from '@nessie/schemas'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { checkSpaceSettings } from './space-settings.mjs'
import { checkFolderSettings } from './folder-settings.mjs'
import { checkSpaceProject } from './space-project.mjs'
import { checkSpaceDeletion } from './space-deletion.mjs'
import { checkRootMenus } from './root-menus.mjs'
import { checkSiblingHistory } from './sibling-history.mjs'
import { checkLatestMenu, checkReceivedMenu } from './virtual-menus.mjs'
import { installDocumentFixtures, spaceId, folderId, nestedId, plainId, htmlId, projectId }
  from '../document-reader/fixtures.mjs'

const output = process.env.DOCUMENTS_CONTEXT_MENU_EVIDENCE_DIR
if (!output) throw new Error('Set DOCUMENTS_CONTEXT_MENU_EVIDENCE_DIR outside the checkout')
await mkdir(output, { recursive: true })

const emptyFolderId = '00000000-0000-4000-8000-000000000181'
const oneItemFolderId = '00000000-0000-4000-8000-000000000182'
const leaseId = '00000000-0000-4000-8000-000000000183'

/** The fixture world plus an empty folder and a folder holding one file, beside Laundry. */
const installWorld = async (context, { projectDocuments = false } = {}) => {
  const { documentFixture } = await installDocumentFixtures(context, { includeArchive: true, projectDocuments })
  const pages = documentFixture.listedPages
  const folder = pages.find(page => page.id === nestedId)
  const doc = pages.find(page => page.id === plainId)
  pages.push(
    { ...structuredClone(folder), id: emptyFolderId, title: 'Archive 2025', parentPageId: folderId },
    { ...structuredClone(folder), id: oneItemFolderId, title: 'Contracts', parentPageId: folderId },
    { ...structuredClone(doc), id: leaseId, kind: 'file', title: 'Lease.pdf', parentPageId: oneItemFolderId },
  )
  const deletes = []
  const moves = []
  await context.route('**/api/v1/knowledge/pages/*', async route => {
    if (route.request().method() !== 'DELETE') return route.fallback()
    const id = new URL(route.request().url()).pathname.split('/').at(-1)
    deletes.push(id)
    const doomed = new Set([id])
    for (let grew = true; grew;) {
      grew = false
      for (const page of pages) {
        if (!page.parentPageId || !doomed.has(page.parentPageId) || doomed.has(page.id)) continue
        doomed.add(page.id)
        grew = true
      }
    }
    const [removed] = pages.filter(page => page.id === id)
    for (let index = pages.length - 1; index >= 0; index--) if (doomed.has(pages[index].id)) pages.splice(index, 1)
    await route.fulfill({ json: { data: { ...removed, status: 'archived' } } })
  })
  await context.route('**/api/v1/knowledge/pages/*/move', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    const body = route.request().postDataJSON()
    moves.push({ id, parentPageId: body.parentPageId })
    const page = pages.find(entry => entry.id === id)
    page.parentPageId = body.parentPageId
    page.revision++
    await route.fulfill({ json: { data: page } })
  })
  // Get Info's walk: everything under the folder, as the server counts it.
  await context.route('**/api/v1/knowledge/pages/*/info', async route => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)
    const counts = { folders: 0, documents: 0, files: 0, spreadsheets: 0 }
    const walk = (parent) => {
      for (const page of pages.filter(entry => entry.parentPageId === parent)) {
        if (page.kind === 'folder') counts.folders++
        else if (page.kind === 'file') counts.files++
        else if (page.kind === 'spreadsheet') counts.spreadsheets++
        else counts.documents++
        walk(page.id)
      }
    }
    walk(id)
    const page = pages.find(entry => entry.id === id)
    assert.ok(page, `Missing document ${id}`)
    const data = KnowledgeItemInfoSchema.parse({
      id, target: 'page', kind: page.kind, title: page.title, counts, truncated: false,
      createdAt: page.createdAt, updatedAt: page.updatedAt, createdBy: page.createdBy,
      sizeBytes: '68', storageBytes: '68', retainedVersions: 0, mime: null, taskId: null,
      indexing: { indexed: 0, pending: 0, notIndexed: 0 }, ownIndexing: { state: 'not_applicable' },
      canRetryIndexing: false, home: { spaceId, projectId, ownerAgentId: null, parentPath: [],
        spaceName: projectDocuments ? 'Hotel operations — Documents' : 'My Documents',
        rootKind: projectDocuments ? 'project' : 'personal', projectName: projectDocuments ? 'Hotel operations' : null },
      access: projectDocuments ? { mode: 'project', projectId, projectName: 'Hotel operations', memberCount: 1 }
        : { mode: 'personal', canShare: true, shareCount: 0 },
    })
    await route.fulfill({ json: { data } })
  })
  await context.route(`**/api/v1/knowledge/pages/${plainId}/public-link`, route =>
    route.fulfill({ json: { data: { link: null, canManage: true, blockedBy: null } } }))
  await context.route(`**/api/v1/knowledge/pages/${plainId}/shares`, route => route.fulfill({ json: { data: [] } }))
  return { deletes, moves, pages }
}

const rowMenu = async (page, scope, name) => {
  await scope.locator('[data-finder-tree-row], [data-finder-row]').filter({ hasText: name }).filter({ visible: true })
    .first().click({ button: 'right' })
  return page.getByRole('menu')
}

const dialogNamed = (page, name) => page.getByRole('dialog', { name, exact: true })

const checkCopyLink = async (page, surface) => {
  // Keep the system clipboard untouched, even on success.
  await page.evaluate(() => {
    window.documentCopies = []
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: async value => {
        window.documentCopies.push(value)
        if (window.documentCopies.length === 1) throw new DOMException('Denied', 'NotAllowedError')
      },
    } })
  })
  const copy = async () => {
    const menu = await rowMenu(page, surface, 'Markdown notes')
    await menu.getByRole('menuitem', { name: 'Copy link', exact: true }).click()
  }
  const copied = page.getByText('Link copied', { exact: true })
  await copy()
  await page.getByText('Couldn’t copy the link.', { exact: true }).waitFor()
  assert.equal(await copied.count(), 0)
  await copy()
  await copied.waitFor()
  const addresses = await page.evaluate(() => window.documentCopies)
  assert.equal(addresses.length, 2)
  assert.equal(addresses[0], addresses[1])
  assert.equal(new URL(addresses[1]).searchParams.get('pageId'), plainId)
  assert.ok(new URL(addresses[1]).pathname.endsWith(`/knowledge-base/spaces/${spaceId}`))
}

const shareFromInfo = async (page, menu, project) => {
  await menu.getByRole('menuitem', { name: /^Get Info/ }).click()
  const details = dialogNamed(page, 'Markdown notes')
  let membersAvailable = false
  if (project) {
    await page.route(`**/api/v1/tasks/projects/${projectId}/members`, route => membersAvailable
      ? route.fulfill({ json: { data: [{ userId: '00000000-0000-4000-8000-000000000321', displayName: 'Morgan Keane' }] } })
      : route.fulfill({ status: 503, json: { error: { code: 'UNAVAILABLE', message: 'Unavailable' } } }))
  }
  await details.getByRole('button', { name: 'Share', exact: true }).click()
  const sharing = dialogNamed(page, 'Share “Markdown notes”')
  await sharing.waitFor()
  const picker = sharing.getByRole('button', { name: 'Add a person…', exact: true })
  if (project) {
    await sharing.getByText('Everyone in the project Hotel operations can see this.', { exact: true }).waitFor()
    assert.equal(await picker.count(), 0)
    const retry = sharing.getByRole('button', { name: 'Retry access check', exact: true })
    await retry.waitFor()
    membersAvailable = true
    await retry.click()
    await sharing.getByText('Morgan Keane', { exact: true }).waitFor()
    assert.equal(await retry.count(), 0)
  } else {
    await picker.waitFor()
    await sharing.getByRole('radio', { name: 'Can edit', exact: true }).waitFor()
  }
  await sharing.getByRole('button', { name: 'Done', exact: true }).click()
  await sharing.waitFor({ state: 'hidden' })
}

const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  const onlyWidth = process.env.DOCUMENTS_CONTEXT_MENU_WIDTH
  for (const width of (onlyWidth ? [Number(onlyWidth)] : [1280, 390])) {
    await checkRootMenus(browser, ADMIN_URL, width, 'columns')
    if (width === 1280) await checkRootMenus(browser, ADMIN_URL, width, 'list')
    await checkReceivedMenu(browser, ADMIN_URL, width)
    if (width === 1280) await checkLatestMenu(browser, ADMIN_URL, installWorld)
    const shot = (name) => resolve(output, `${width}-${name}.png`)
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 })
    const { deletes, moves } = await installWorld(context)
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    const errors = []
    page.on('pageerror', error => errors.push(String(error)))
    const view = width === 390 ? 'columns' : 'tree'
    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}/items/${folderId}/${nestedId}?view=${view}`)
    await page.getByText('Markdown notes', { exact: true }).first().waitFor({ state: 'visible', timeout: 90_000 })
    const surface = width === 390 ? page.locator('[data-phone-navigation-layer="current"]') : page

    // ── Right-click in the Documents menu ────────────────────────────────
    let menu = await rowMenu(page, surface, 'Markdown notes')
    await menu.waitFor()
    const items = await menu.getByRole('menuitem').allInnerTexts()
    assert.ok(items.some(label => label.startsWith('Move to')), `document menu offers Move to: ${items}`)
    assert.ok(items.some(label => label.startsWith('Delete')), `document menu offers Delete: ${items}`)
    await page.screenshot({ path: shot('document-menu'), animations: 'disabled' })
    await shareFromInfo(page, menu, false)
    await checkCopyLink(page, surface)
    menu = await rowMenu(page, surface, 'Markdown notes')
    if (width === 1280) {
      await page.keyboard.press('Escape')
      menu = await rowMenu(page, page.locator('[data-sidebar-menu="documents"]'), 'Researcher')
      assert.deepEqual((await menu.getByRole('menuitem').allInnerTexts()).map(label => label.split('\n')[0]),
        ['Open', 'Open agent', 'Get Info', 'Share'])
      await page.screenshot({ path: shot('agent-menu'), animations: 'disabled' })
      await page.keyboard.press('Escape')
      menu = await rowMenu(page, page.locator('[data-sidebar-menu="documents"]'), 'Markdown notes')
    }

    // ── Move to…: the Documents menu's own tree ──────────────────────────
    await menu.getByRole('menuitem', { name: /^Move to/ }).click()
    const move = dialogNamed(page, 'Move “Markdown notes” to…')
    await move.waitFor()
    const tree = move.locator('[data-move-to-tree]')
    await tree.getByText('Hotel operations', { exact: true }).waitFor()
    assert.equal(await tree.getByRole('heading', { name: 'Agents' }).count(), 1)
    assert.equal(await tree.getByRole('heading', { name: 'Spaces' }).count(), 1)
    // Named as the menu names them: the agent, not its "— Documents" space.
    await tree.getByText('Researcher', { exact: true }).waitFor()
    assert.equal(await tree.getByText('Researcher — Documents').count(), 0)
    // The folder it is in now is on screen, open on the way there, and refused.
    const laundry = tree.locator(`[data-move-target="${nestedId}"]`)
    assert.equal(await laundry.getAttribute('aria-disabled'), 'true')
    assert.match(await laundry.innerText(), /\(current\)/)
    // A folder with folders inside opens with its chevron, without being chosen.
    const contracts = tree.locator(`[data-move-target="${oneItemFolderId}"]`)
    assert.equal(await contracts.count(), 1)
    // Folders keep the menu's order, by name.
    const order = (await tree.locator('[data-move-target]').allInnerTexts()).map(text => text.split(/\n/)[0].trim())
    assert.ok(order.indexOf('Archive 2025') < order.indexOf('Contracts')
      && order.indexOf('Contracts') < order.indexOf('Laundry'), `menu order: ${order}`)
    await page.screenshot({ path: shot('move-tree'), animations: 'disabled' })
    // One root folder is open at a time, as in the menu.
    await tree.getByRole('button', { name: 'Expand Researcher' }).click()
    await tree.getByRole('button', { name: 'Collapse Researcher' }).waitFor()
    assert.equal(await contracts.count(), 0)
    assert.equal(await move.getByRole('button', { name: 'Move', exact: true }).isDisabled(), true)
    await tree.getByRole('button', { name: 'Expand My Documents' }).click()
    await tree.locator(`[data-move-target="${folderId}"]`).click()
    assert.equal(await tree.locator(`[data-move-target="${folderId}"]`).getAttribute('aria-pressed'), 'true')
    await move.getByRole('button', { name: 'Move', exact: true }).click()
    await move.waitFor({ state: 'hidden' })
    assert.deepEqual(moves, [{ id: plainId, parentPageId: folderId }])

    // ── Delete: one question for one document ────────────────────────────
    menu = await rowMenu(page, surface, 'Rich text notes')
    await menu.getByRole('menuitem', { name: /^Delete/ }).click()
    let confirm = dialogNamed(page, 'Delete “Rich text notes”?')
    await confirm.getByText('Are you sure you want to delete this document?', { exact: false }).waitFor()
    await page.screenshot({ path: shot('delete-document'), animations: 'disabled' })
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
    await confirm.waitFor({ state: 'hidden' })
    assert.deepEqual(deletes, [htmlId])
    assert.equal(await dialogNamed(page, 'Are you really, really sure?').count(), 0)

    // Back up to Hotel operations, where the three folders are rows.
    await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}/items/${folderId}?view=${view}`)
    const hotel = width === 390 ? page.locator('[data-phone-navigation-layer="current"]') : page
    await hotel.getByText('Contracts', { exact: true }).first().waitFor({ state: 'visible', timeout: 60_000 })

    // ── An empty folder, and a folder with one item, ask once ────────────
    for (const [title, id, line] of [
      ['Archive 2025', emptyFolderId, 'It is empty.'],
      ['Contracts', oneItemFolderId, 'It contains 1 item, which will be deleted too.'],
    ]) {
      menu = await rowMenu(page, hotel, title)
      await menu.getByRole('menuitem', { name: /^Delete/ }).click()
      confirm = dialogNamed(page, `Delete “${title}”?`)
      await confirm.getByText(line, { exact: false }).waitFor()
      if (id === oneItemFolderId) await page.screenshot({ path: shot('delete-folder-one-item'), animations: 'disabled' })
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click()
      await confirm.waitFor({ state: 'hidden' })
      assert.equal(deletes.at(-1), id)
    }

    // ── A folder with more inside asks twice; Cancel on the second keeps it ─
    const before = deletes.length
    menu = await rowMenu(page, hotel, 'Laundry')
    await menu.getByRole('menuitem', { name: /^Delete/ }).click()
    confirm = dialogNamed(page, 'Delete “Laundry”?')
    await confirm.getByText('It contains 2 items, which will be deleted too.', { exact: false }).waitFor()
    await page.screenshot({ path: shot('delete-folder-first'), animations: 'disabled' })
    await confirm.getByRole('button', { name: 'Yes, continue', exact: true }).click()
    let final = dialogNamed(page, 'Are you really, really sure?')
    await final.waitFor()
    // The press that answered the first question cannot answer this one.
    assert.equal(await final.getByRole('button', { name: 'Yes, delete everything' }).isDisabled(), true)
    await final.getByText('You are deleting everything, for everyone: “Laundry” and the 2 items inside it.',
      { exact: false }).waitFor()
    await page.screenshot({ path: shot('delete-folder-final'), animations: 'disabled' })
    await final.getByRole('button', { name: 'Cancel', exact: true }).click()
    await final.waitFor({ state: 'hidden' })
    assert.equal(deletes.length, before, 'Cancel on the second question deletes nothing')

    menu = await rowMenu(page, hotel, 'Laundry')
    await menu.getByRole('menuitem', { name: /^Delete/ }).click()
    await dialogNamed(page, 'Delete “Laundry”?').getByRole('button', { name: 'Yes, continue', exact: true }).click()
    final = dialogNamed(page, 'Are you really, really sure?')
    await final.getByRole('button', { name: 'Yes, delete everything' }).click()
    await final.waitFor({ state: 'hidden' })
    assert.deepEqual(deletes.slice(before), [nestedId])
    if (width === 1280) {
      // A root folder's Open opens it, as pressing its row does.
      menu = await rowMenu(page, page.locator('[data-sidebar-menu="documents"]'), 'Researcher')
      await menu.getByRole('menuitem', { name: 'Open', exact: true }).click()
      await page.waitForURL(/\/knowledge-base\/agents\//)
    }
    assert.deepEqual(errors, [])
    console.log(`PASS ${width}: document and agent menus, Move to tree, one-question deletes, two-question folder delete and cancel`)
    await context.close()
  }

  if (!onlyWidth || Number(onlyWidth) === 1280) {
    await checkSiblingHistory(browser, ADMIN_URL)
    await checkSpaceSettings(browser, ADMIN_URL)
    await checkFolderSettings(browser, ADMIN_URL)
    await checkSpaceProject(browser, ADMIN_URL)
    await checkSpaceDeletion(browser, ADMIN_URL, false)
    await checkSpaceDeletion(browser, ADMIN_URL, true)
  }

  // ── A project's Docs in the Projects menu: same menu, Projects in the tree ─
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const { moves } = await installWorld(context, { projectDocuments: true })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(String(error)))
  await page.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}/items/${folderId}/${nestedId}?view=tree`)
  await page.getByText('Markdown notes', { exact: true }).first().waitFor({ state: 'visible', timeout: 90_000 })
  const sidebar = page.locator('[data-sidebar-menu="projects"]')
  await shareFromInfo(page, await rowMenu(page, sidebar, 'Markdown notes'), true)
  const menu = await rowMenu(page, sidebar, 'Markdown notes')
  await menu.getByRole('menuitem', { name: /^Move to/ }).click()
  const move = dialogNamed(page, 'Move “Markdown notes” to…')
  const tree = move.locator('[data-move-to-tree]')
  await tree.getByRole('heading', { name: 'Projects' }).waitFor()
  await tree.getByText('Hotel operations', { exact: true }).first().waitFor()
  await page.screenshot({ path: resolve(output, '1280-project-move-tree.png'), animations: 'disabled' })
  await tree.locator(`[data-move-target="${spaceId}"]`).click()
  await move.getByRole('button', { name: 'Move', exact: true }).click()
  await move.waitFor({ state: 'hidden' })
  assert.deepEqual(moves, [{ id: plainId, parentPageId: null }])
  assert.deepEqual(errors, [])
  console.log('PASS 1280 project Docs: Projects menu right-click, Move to tree with the Projects section')
  await context.close()
} finally {
  await browser.close()
  await stopProcess(server)
}
