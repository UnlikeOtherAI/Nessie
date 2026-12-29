#!/usr/bin/env node
// Headless visual regression for Knowledge Tree and document creation.
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL, API_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { seedKnowledgeAgent } from '../navigation/lib/agent-seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'
import { checkFileHistoryDownload } from './file-history-download.mjs'

let api
let admin
let browser
const captureBaseline = process.argv.includes('--before')
const startBaselineServers = process.argv.includes('--start-baseline-servers')
const artifacts = resolve(process.env.NESSIE_FORMS_ARTIFACTS_DIR ?? '/private/tmp/nessie-product-validation')
// The view strip saves the account's navigation style, and this suite signs in
// as the database's own dev-login user, so the views it picks below would
// preset the Documents view of every suite that runs after it. It puts the
// style back as it found it. The API cannot unset a preference, so an account
// that had never chosen is left on Classic, which is what it resolves to.
let restoreNavigationStyle = null
try {
  if (captureBaseline && !startBaselineServers) {
    const health = await fetch(`${API_URL}/api/health`)
    assert.ok(health.ok, '--before requires the base checkout API to be running')
    api = { output: () => '' }
  } else api = await startApi({ reuseExisting: false })
  await mkdir(artifacts, { recursive: true })
  let seed
  try {
    seed = await seedTeam(api)
  } catch (error) {
    console.error(api.output().slice(-4000).replaceAll(/token=[^\s"']+/gu, 'token=[redacted]'))
    throw error
  }
  const startingStyle = (await call('/api/auth/me', { token: seed.token })).user.preferences?.navigationStyle
  restoreNavigationStyle = () => call('/api/auth/me/preferences', {
    body: { navigationStyle: startingStyle ?? 'classic' },
    method: 'PATCH',
    token: seed.token,
  })
  const initialRoot = await call('/api/v1/knowledge/root', { token: seed.token })
  if (initialRoot.agentHomes.length === 0) await seedKnowledgeAgent(seed)
  admin = captureBaseline && !startBaselineServers ? null : await startAdmin({ reuseExisting: false })
  const root = await call('/api/v1/knowledge/root', { token: seed.token })
  const projectRoot = root.projects.find(({ projectId }) => projectId === seed.project.id)
  assert.ok(projectRoot, 'project root is visible')
  assert.ok(root.agentHomes.length > 0, 'fixture includes an agent document home')
  const suffix = Date.now().toString(36)
  const folder = await call(`/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, {
    body: { kind: 'folder', title: `Tree transition ${suffix}` },
    method: 'POST',
    token: seed.token,
  })
  const imageTitle = `Tree preview ${suffix}.png`
  const imageBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=',
    'base64',
  )
  const imageForm = new FormData()
  imageForm.set('file', new Blob([imageBytes], { type: 'image/png' }), imageTitle)
  const imageResponse = await fetch(`${API_URL}/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/files`, {
    body: imageForm,
    headers: { authorization: `Bearer ${seed.token}` },
    method: 'POST',
  })
  const imageResult = await imageResponse.json()
  assert.equal(imageResponse.status, 201, `test image uploads: ${JSON.stringify(imageResult)}`)
  const imagePage = imageResult.data
  browser = await launchBrowser()
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), seed.token)
  const treePane = page.locator('[data-knowledge-tree-pane]').last()
  const tree = treePane.locator('.knowledge-sidebar-tree-panel')
  const row = (id) => tree.locator(`[data-finder-tree-row="true"][data-finder-row="${id}"]`)
  const publishedTitle = `Published from create ${suffix}`
  const draftTitle = `Saved as draft ${suffix}`
  const go = (path) => page.goto(
    `${ADMIN_URL}${path}${path.includes('?') ? '&' : '?'}view=tree`,
    { timeout: 120_000, waitUntil: 'domcontentloaded' },
  )
  const frostedSurface = async (locator) => locator.evaluate((element) => {
    const styles = getComputedStyle(element)
    const alpha = styles.backgroundColor.match(/(?:\/|,)\s*(0?\.\d+)\s*\)$/u)
    return { alpha: alpha ? Number(alpha[1]) : null, blur: styles.backdropFilter }
  })

  await go('/knowledge-base')
  await page.getByRole('button', { name: /new space/i }).click({ timeout: 120_000 })
  const spaceDialog = page.getByRole('dialog')
  let blockedSpace = 0
  const preventEmptySpace = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    blockedSpace += 1
    return route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Fixture blocks empty space' }),
    })
  }
  await page.route('**/api/v1/knowledge/spaces', preventEmptySpace)
  const originalViewport = page.viewportSize()
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    if (width === 390) {
      await page.getByRole('button', { name: /^(Create new|New)$/i }).first().click()
      await page.getByRole('menuitem', { name: /^Space/i }).click()
    }
    await spaceDialog.getByRole('button', { name: /create|save/i }).last().click()
    if (!captureBaseline) {
      const spaceName = spaceDialog.getByRole('textbox').first()
      assert.equal(await spaceName.getAttribute('aria-invalid'), 'true')
      await spaceDialog.getByRole('alert').waitFor()
    }
    await page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(artifacts, `knowledge-space-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`) })
    await spaceDialog.getByRole('button', { name: /cancel/i }).click()
    await spaceDialog.waitFor({ state: 'hidden' })
  }
  if (!captureBaseline) assert.equal(blockedSpace, 0, 'invalid space name never posts a space')
  if (originalViewport) await page.setViewportSize(originalViewport)
  await page.unroute('**/api/v1/knowledge/spaces', preventEmptySpace)

  await page.getByRole('button', { name: 'Create new' }).first().click()
  const createMenu = page.getByRole('menu', { name: 'Create' })
  await createMenu.waitFor()
  const createSurface = await frostedSurface(createMenu)
  assert.deepEqual(createSurface, { alpha: 0.7, blur: 'blur(20px) saturate(1.2)' },
    'Create menu has the shared 70%-opaque frosted surface')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Account menu' }).first().click()
  const accountMenu = page.getByRole('menu', { name: 'Account menu' })
  await accountMenu.waitFor()
  const accountAppearance = await accountMenu.evaluate((element) => {
    const panelColorProbe = document.createElement('div')
    panelColorProbe.style.backgroundColor = 'var(--panel)'
    element.append(panelColorProbe)
    const panelColor = getComputedStyle(panelColorProbe).backgroundColor
    panelColorProbe.remove()
    const styles = getComputedStyle(element)
    return {
      background: styles.backgroundColor,
      blur: styles.backdropFilter,
      panelColor,
      radius: styles.borderRadius,
      width: Math.round(element.getBoundingClientRect().width),
    }
  })
  assert.deepEqual(accountAppearance, {
    background: accountAppearance.panelColor,
    blur: 'none',
    panelColor: accountAppearance.panelColor,
    radius: '12px',
    width: 260,
  }, 'account menu uses the Channels popup surface and compact width')
  const settingsRow = accountMenu.getByRole('link', { name: 'Your settings' })
  assert.ok(await settingsRow.locator('svg.lucide').count(), 'account actions use outlined icons')
  assert.equal(await settingsRow.evaluate((element) => Math.round(element.getBoundingClientRect().height)), 32,
    'account actions use the Channels menu row height')
  await page.screenshot({ path: '/private/tmp/nessie-account-menu-channels.png', fullPage: true })
  await page.keyboard.press('Escape')
  await row('virtual:agents').click()
  await page.waitForURL(/\/knowledge-base\/agents\?view=tree/)
  assert.equal(new URL(page.url()).searchParams.get('view'), 'tree')
  assert.equal(await page.locator('[data-column-browser-track]').count(), 0)
  assert.equal(await tree.count(), 1, 'Agents stays in one Tree hierarchy')
  const home = root.agentHomes[0]
  await row(home.spaceId).click()
  await page.waitForURL(new RegExp(`/knowledge-base/agents/${home.ownerAgentId}`))
  await row(home.spaceId).and(page.locator('[aria-current="page"]')).waitFor()
  assert.equal(await page.locator('[data-column-browser-track]').count(), 0)
  assert.equal(await tree.count(), 1, 'agent home does not create a second tree column')
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-agents-tree.png', fullPage: true })
  const agentPages = await call(`/api/v1/knowledge/spaces/${home.spaceId}/pages`, { token: seed.token })
  for (const entry of agentPages.filter(({ parentPageId }) => !parentPageId)) {
    await row(entry.id).first().waitFor()
    const matches = await row(entry.id).evaluateAll((elements) => elements.map((element) => ({
      inSpaces: Boolean(element.closest('#finder-spaces')),
      parent: element.parentElement?.parentElement?.textContent?.slice(0, 100),
    })))
    assert.equal(matches.length, 1, `${entry.title} appears once in Tree: ${JSON.stringify(matches)}`)
  }

  const projectPath = `/knowledge-base/spaces/${projectRoot.space.spaceId}`
  await go(projectPath)
  await row(projectRoot.space.spaceId).waitFor()
  await row(folder.id).waitFor()
  await page.route(`**/api/v1/knowledge/spaces/${root.myDocuments.spaceId}/page-summaries`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 900))
    await route.continue()
  })
  await row(root.myDocuments.spaceId).click()
  await page.waitForURL(new RegExp(`/knowledge-base/spaces/${root.myDocuments.spaceId}\\?view=tree`))
  await page.waitForTimeout(100)
  assert.equal(await row(folder.id).count(), 0,
    'the previous project folder never flashes under My Documents while its pages load')
  await row(projectRoot.space.spaceId).click()
  await page.waitForURL(new RegExp(`/knowledge-base/spaces/${projectRoot.space.spaceId}\\?view=tree`))
  await row(folder.id).click()
  await row(folder.id).and(page.locator('[aria-current="page"]')).waitFor()
  assert.equal(await page.locator('[data-column-browser-track]').count(), 0)
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-folder-tree.png', fullPage: true })
  await row(projectRoot.space.spaceId).click()
  await row(imagePage.id).waitFor()
  await row(imagePage.id).getByText('Draft', { exact: true }).waitFor({ state: 'hidden' })
  await row(imagePage.id).click()
  await page.getByText(imageTitle, { exact: true }).last().waitFor()
  await page.getByRole('img', { name: imageTitle }).waitFor()
  assert.equal(await page.getByRole('button', { name: `Back from ${imageTitle}` }).count(), 0,
    'Tree file detail uses the adjacent hierarchy instead of a Back button')
  await page.getByRole('button', { name: 'History' }).last().waitFor()
  await page.getByRole('button', { name: 'Upload new version' }).last().waitFor()
  const fileActions = page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
  await fileActions.waitFor()
  await fileActions.getByRole('button', { name: 'Download' }).waitFor()
  assert.equal(await page.locator('header [data-page-header-action="history"]:visible').count(), 0,
    'file actions are not duplicated in the top navigation')
  assert.equal(await page.getByRole('tablist', { name: 'File sections' }).count(), 0)
  await fileActions.getByRole('button', { name: 'Add attachment' }).waitFor()
  assert.equal(await page.locator('#knowledge-page-attachments:visible').count(), 0,
    'a file with no attachments has no attachment section')
  await page.locator('#knowledge-comments-title:visible').last().waitFor()
  assert.equal(new URL(page.url()).searchParams.has('detail'), false)
  const fileBar = await fileActions.evaluate((element) => ({
    bottom: element.getBoundingClientRect().bottom,
    blur: getComputedStyle(element).backdropFilter,
    viewport: window.innerHeight,
  }))
  assert.ok(fileBar.bottom <= fileBar.viewport && fileBar.bottom > fileBar.viewport - 80,
    `file actions float at the pane bottom: ${JSON.stringify(fileBar)}`)
  assert.notEqual(fileBar.blur, 'none', 'file actions use a frosted backdrop')
  assert.deepEqual(await frostedSurface(fileActions), { alpha: 0.7, blur: 'blur(20px) saturate(1.2)' },
    'the detail action bar matches the frosted menus')
  await page.waitForTimeout(250)
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-image-tree.png', fullPage: true })
  await fileActions.getByRole('button', { name: 'History' }).click()
  const fileHistory = page.getByRole('dialog', { name: 'Version history' })
  await fileHistory.waitFor()
  await fileHistory.getByText(imageTitle, { exact: true }).waitFor()
  await fileHistory.getByRole('button', { name: 'Download this version' }).waitFor()
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-file-history-dialog.png' })
  if (!captureBaseline) await checkFileHistoryDownload(page, fileHistory, imagePage, imageBytes)
  await page.keyboard.press('Escape')
  await fileHistory.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: 'View: Tree' }).click()
  await page.getByRole('menuitemradio', { name: 'Columns' }).click()
  await page.getByRole('button', { name: `Back from ${imageTitle}` }).click()
  await page.getByRole('button', { name: 'View: Columns' }).click()
  await page.getByRole('menuitemradio', { name: 'Tree' }).click()
  assert.equal(await page.getByRole('button', { name: `Back from ${imageTitle}` }).count(), 0)
  await row(projectRoot.space.spaceId).click()
  await page.locator('[data-page-header-action="sharing-settings"]:visible').last().click()
  const settings = page.getByRole('dialog').last()
  await settings.getByText(`${seed.project.name} settings`).waitFor()
  assert.equal(await settings.getByRole('textbox', { name: 'Project folder' }).inputValue(), seed.project.name)
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-project-settings.png', fullPage: true })
  await settings.getByRole('button', { name: 'Close' }).click()

  const newAction = page.locator('[data-page-header-action="new"]:visible').last()
  assert.ok(await newAction.locator('svg.lucide').count(), 'New trigger uses an outline icon')
  await newAction.click()
  const newMenu = page.getByRole('menu', { name: 'New' })
  await newMenu.waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-new-menu.png', fullPage: true })
  assert.ok((await newMenu.boundingBox())?.width <= 260, 'New uses the compact sidebar menu width')
  assert.equal(await newMenu.getByText('New', { exact: true }).count(), 0,
    'New does not repeat its trigger label inside the menu')
  assert.ok(await newMenu.getByRole('menuitem', { name: 'Document' }).locator('svg.lucide').count(),
    'New uses outlined menu row icons')
  await page.keyboard.press('Escape')
  const sortAction = page.locator('[data-page-header-action="sort"]:visible').last()
  assert.ok(await sortAction.locator('svg.lucide').count(), 'Sort trigger uses an outline icon')
  await sortAction.click()
  const sortMenu = page.getByRole('menu', { name: /Sort:/ })
  await sortMenu.waitFor()
  assert.ok((await sortMenu.boundingBox())?.width <= 260, 'Sort uses the compact sidebar menu width')
  assert.equal(await sortMenu.getByText('Sort: Name', { exact: true }).count(), 0,
    'Sort does not repeat its trigger label inside the menu')
  assert.ok(await sortMenu.getByRole('menuitemradio', { name: 'Name' }).locator('svg.lucide').count(),
    'Sort uses outlined menu row icons')
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-sort-menu.png', fullPage: true })
  await page.keyboard.press('Escape')
  const viewAction = page.locator('[data-page-header-action="view"]:visible').last()
  assert.ok(await viewAction.locator('svg.lucide').count(), 'View trigger uses an outline icon')
  await viewAction.click()
  const viewMenu = page.getByRole('menu', { name: /View:/ })
  await viewMenu.waitFor()
  assert.ok((await viewMenu.boundingBox())?.width <= 260, 'View uses the compact sidebar menu width')
  assert.equal(await viewMenu.getByText('View: Tree', { exact: true }).count(), 0,
    'View does not repeat its trigger label inside the menu')
  assert.ok(await viewMenu.getByRole('menuitemradio', { name: 'Tree' }).locator('svg.lucide').count(),
    'View uses outlined menu row icons')
  await viewMenu.screenshot({ path: '/private/tmp/nessie-knowledge-view-menu.png' })
  await page.keyboard.press('Escape')
  await newAction.click()
  await page.getByRole('menuitem', { name: 'Document' }).click()
  const createActions = page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
  await createActions.getByRole('button', { name: 'Cancel' }).waitFor()
  await createActions.getByRole('button', { name: 'Save as draft' }).waitFor()
  await createActions.getByRole('button', { name: 'Publish' }).waitFor()
  let blockedCreate = 0
  const preventInvalidCreate = async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    blockedCreate += 1
    return route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Fixture blocks invalid create' }),
    })
  }
  await page.route(`**/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, preventInvalidCreate)
  await createActions.getByRole('button', { name: 'Publish' }).click()
  if (!captureBaseline) {
    const title = page.getByRole('textbox', { name: 'Document title' })
    assert.equal(await title.getAttribute('aria-invalid'), 'true')
    await page.getByRole('alert').filter({ hasText: /title/i }).waitFor()
  }
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(artifacts, `knowledge-document-create-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`) })
  }
  if (!captureBaseline) assert.equal(blockedCreate, 0, 'invalid title never posts a document')
  await page.unroute(`**/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, preventInvalidCreate)
  await page.setViewportSize({ width: 1440, height: 900 })
  await createActions.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Create new' }).first().click()
  await page.getByRole('menuitem', { name: 'Document' }).click()
  const retryActions = page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
  await retryActions.getByRole('button', { name: 'Publish' }).waitFor()
  await page.getByRole('textbox', { name: 'Document title' }).fill(publishedTitle)
  await retryActions.getByRole('button', { name: 'Publish' }).click()
  await page.getByRole('heading', { name: publishedTitle, exact: true }).last().waitFor()
  assert.equal(await page.getByRole('button', { name: `Back from ${publishedTitle}` }).count(), 0,
    'Tree document detail uses the adjacent hierarchy instead of a Back button')
  const publishedPages = await call(`/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, {
    token: seed.token,
  })
  const published = publishedPages.find(({ title }) => title === publishedTitle)
  assert.equal(published?.status, 'published', 'primary creation action publishes immediately')
  const documentActions = page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
  await documentActions.waitFor()
  assert.equal(await page.locator('header [data-page-header-action="history"]:visible').count(), 0,
    'document actions are not duplicated in the top navigation')
  await documentActions.getByRole('button', { name: 'More document actions' }).click()
  await page.getByRole('menuitem', { name: 'Archive document' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('tablist', { name: 'Document sections' }).count(), 0)
  const editAction = documentActions.getByRole('button', { name: 'Edit' })
  await editAction.waitFor()
  assert.equal(await editAction.textContent(), 'Edit', 'Edit keeps its visible label')
  assert.equal(await editAction.evaluate((element) => element.classList.contains('admin-page-action-primary')), true,
    'Edit uses the primary blue action style')
  assert.equal(await page.locator('#knowledge-page-attachments:visible').count(), 0,
    'a document with no attachments has no attachment section')
  await page.locator('#knowledge-comments-title:visible').last().waitFor()
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-document-tree.png', fullPage: true })
  await editAction.click()
  const editorActions = page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
  // An open document saves as it is typed: Done leaves, and nothing asks to be saved or cancelled.
  await editorActions.getByRole('button', { name: 'Done' }).waitFor()
  assert.equal(await editorActions.getByRole('button', { name: 'Save version' }).count(), 0,
    'the editor has no Save version')
  assert.equal(await editorActions.getByRole('button', { name: 'Cancel' }).count(), 0, 'nothing to cancel')
  assert.equal(await page.locator('header [data-page-header-action="page-editor-done"]:visible').count(), 0,
    'Done is in the floating bar, not the top header')
  let blockedEdit = 0
  const preventInvalidEdit = async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    blockedEdit += 1
    return route.fulfill({
      status: 422,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'Fixture blocks invalid edit' }),
    })
  }
  await page.route(`**/api/v1/knowledge/pages/${published.id}`, preventInvalidEdit)
  const editingTitle = page.getByRole('textbox', { name: 'Document title' })
  await editingTitle.fill('')
  await editingTitle.blur()
  if (!captureBaseline) {
    assert.equal(await editingTitle.getAttribute('aria-invalid'), 'true')
    await page.getByRole('alert').filter({ hasText: /title/i }).waitFor()
  }
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.screenshot({ animations: 'disabled', fullPage: true,
      path: resolve(artifacts, `knowledge-document-edit-validation-${captureBaseline ? 'before' : 'after'}-${width}.png`) })
  }
  if (!captureBaseline) assert.equal(blockedEdit, 0, 'invalid title never patches a document')
  await page.unroute(`**/api/v1/knowledge/pages/${published.id}`, preventInvalidEdit)
  await page.setViewportSize({ width: 1440, height: 900 })
  await editingTitle.fill(publishedTitle)
  await editingTitle.blur()
  await page.waitForTimeout(300)
  await page.getByRole('textbox', { name: 'Labels' }).scrollIntoViewIfNeeded()
  const editorBar = await editorActions.evaluate((element) => ({
    bottom: element.getBoundingClientRect().bottom,
    viewport: window.innerHeight,
  }))
  assert.ok(editorBar.bottom <= editorBar.viewport && editorBar.bottom > editorBar.viewport - 80,
    `editor actions remain at the pane bottom while scrolling: ${JSON.stringify(editorBar)}`)
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-editor-floating-actions.png', fullPage: true })
  await editorActions.getByRole('button', { name: 'Done' }).click()
  await documentActions.getByRole('button', { name: 'Edit' }).waitFor()
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    documentActions.getByRole('button', { name: 'Add attachment' }).click(),
  ])
  await fileChooser.setFiles({
    buffer: Buffer.from('synthetic browser fixture'),
    mimeType: 'text/plain',
    name: 'detail-inline-fixture.txt',
  })
  const attachmentPanel = page.locator('#knowledge-page-attachments:visible').last()
  await attachmentPanel.getByText('detail-inline-fixture.txt').waitFor()
  assert.equal(await attachmentPanel.evaluate((element) => Boolean(element.closest('.kb-reader'))), true,
    'attachments stay inside the document sheet below its content')
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-attachments.png', fullPage: true })
  await page.locator('#knowledge-comments-title:visible').last().scrollIntoViewIfNeeded()
  await page.getByPlaceholder('Add a comment…').waitFor()
  assert.equal(await page.locator('#knowledge-comments-title:visible').last()
    .evaluate((element) => Boolean(element.closest('.kb-reader'))), true,
    'comments stay inside the document sheet below attachments')
  const documentBar = await documentActions.evaluate((element) => ({
    bottom: element.getBoundingClientRect().bottom,
    blur: getComputedStyle(element).backdropFilter,
    viewport: window.innerHeight,
  }))
  assert.ok(documentBar.bottom <= documentBar.viewport && documentBar.bottom > documentBar.viewport - 80,
    `document actions stay visible while scrolling to comments: ${JSON.stringify(documentBar)}`)
  assert.notEqual(documentBar.blur, 'none', 'document actions use a frosted backdrop')
  await page.getByPlaceholder('Add a comment…').last()
    .evaluate((element) => element.scrollIntoView({ block: 'center' }))
  const commentBox = await page.getByPlaceholder('Add a comment…').last().boundingBox()
  const actionBox = await documentActions.boundingBox()
  assert.ok(commentBox && actionBox && commentBox.y + commentBox.height < actionBox.y,
    `the floating actions do not cover the comment composer: ${JSON.stringify({ commentBox, actionBox })}`)

  await go(projectPath)
  await page.locator('[data-page-header-action="new"]:visible').last().click()
  await page.getByRole('menuitem', { name: 'Document' }).click()
  await page.getByRole('textbox', { name: 'Document title' }).fill(draftTitle)
  await page.getByRole('button', { name: 'Save as draft' }).click()
  await page.getByRole('heading', { name: draftTitle, exact: true }).last().waitFor()
  const draftPages = await call(`/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, {
    token: seed.token,
  })
  const draft = draftPages.find(({ title }) => title === draftTitle)
  assert.equal(draft?.status, 'draft')
  await row(draft.id).getByText('Draft', { exact: true }).waitFor()
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-draft-tree.png', fullPage: true })
  await page.locator('[data-testid="knowledge-detail-action-bar"]:visible').last()
    .getByRole('button', { name: 'Publish' }).click()
  await row(draft.id).getByText('Draft', { exact: true }).waitFor({ state: 'hidden' })
  const publishedDraft = await call(`/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, {
    token: seed.token,
  })
  assert.equal(publishedDraft.find(({ id }) => id === draft.id)?.status, 'published',
    'Publish in the bottom action bar changes the selected document')

  await go(projectPath)
  await page.locator('[data-page-header-action="new"]:visible').last().click()
  await page.getByRole('menuitem', { name: 'Document' }).click()
  const labelTitle = `Labels as chips ${suffix}`
  await page.getByRole('textbox', { name: 'Document title' }).fill(labelTitle)
  const labelField = page.getByRole('textbox', { name: 'Labels' })
  await labelField.fill('discard, keep ')
  await page.getByRole('button', { name: 'Remove discard' }).click()
  assert.equal(await page.getByRole('button', { name: 'Remove keep' }).count(), 1)
  await labelField.fill('last')
  await page.screenshot({ path: '/private/tmp/nessie-knowledge-label-editor.png', fullPage: true })
  await page.getByRole('button', { name: 'Publish', exact: true }).click()
  await page.getByRole('heading', { name: labelTitle, exact: true }).last().waitFor()
  const labelPages = await call(`/api/v1/knowledge/spaces/${projectRoot.space.spaceId}/pages`, {
    token: seed.token,
  })
  assert.deepEqual(labelPages.find(({ title }) => title === labelTitle)?.labels?.toSorted(), ['keep', 'last'],
    'chips and unfinished text save as labels')
  console.log(`Knowledge document UX passed at ${API_URL} and ${ADMIN_URL}`)
} finally {
  await browser?.close()
  await restoreNavigationStyle?.().catch((error) => {
    console.error(`could not put the navigation style back: ${error.message}`)
  })
  await stopProcess(admin)
  await stopProcess(api)
}
