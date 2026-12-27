import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, documentListing, spaceId, folderId, nestedId, plainId,
  otherSpaceId, projectId } from '../document-reader/fixtures.mjs'

const output = process.env.KNOWLEDGE_LIVE_EVIDENCE_DIR
if (!output) throw new Error('Set KNOWLEDGE_LIVE_EVIDENCE_DIR outside the checkout')
const baseline = process.env.KNOWLEDGE_LIVE_BASELINE === '1'
const revision = baseline ? 'before' : 'after'
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280,390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width < 1024 })
    const { documentFixture: state } = await installDocumentFixtures(context, {
      liveUpdates: true, projectDocuments: true,
    })
    const sockets = new Set()
    await context.routeWebSocket('**/api/v1/messaging/activity*', socket => {
      sockets.add(socket)
      socket.onClose(() => sockets.delete(socket))
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw))
        if (message.type === 'set_subscriptions') socket.send(JSON.stringify({
          type: 'subscribed', scopes: message.scopes, snapshot: { agents: [] },
        }))
        if (message.type === 'ping') socket.send(JSON.stringify({ type: 'pong', ts: new Date().toISOString() }))
      })
    })
    const reads = []
    const home = page => ({ spaceId: page.spaceId, spaceName: state.visibleSpace.name,
      rootKind: 'project', projectId, projectName: 'Hotel operations', ownerAgentId: null,
      parentPath: page.parentPageId ? [{ id: folderId, title: state.listedPages[0].title },
        ...(page.parentPageId === nestedId ? [{ id: nestedId, title: 'Laundry' }] : [])] : [] })
    const virtual = page => ({ id: page.id, title: page.title, kind: page.kind, status: page.status,
      mime: null, sizeBytes: null, createdBy: page.createdBy, createdAt: page.createdAt,
      updatedAt: page.updatedAt, indexing: { state: 'not_applicable' }, home: home(page) })
    const shared = page => ({ ...virtual(page), access: 'view', sharedAt: page.createdAt,
      sharedByUserId: page.createdBy })
    for (const path of ['latest','shared-with-me','recent-pages']) {
      await context.route(`**/api/v1/knowledge/${path}*`, route => {
        const page = state.listedPages.find(item => item.id === plainId)
        const row = path === 'shared-with-me' ? shared(page) : path === 'latest' ? virtual(page)
          : { id: page.id, spaceId, spaceName: state.visibleSpace.name, title: page.title,
            kind: page.kind, status: page.status, updatedAt: page.updatedAt }
        return route.fulfill({ json: { data: [row], meta: { hasMore: false, nextCursor: null, prevCursor: null } } })
      })
    }
    await context.route('**/api/v1/knowledge/pages/*/info', route => {
      const page = state.listedPages.find(item => new URL(route.request().url()).pathname.endsWith(`${item.id}/info`))
      return route.fulfill({ json: { data: { id: page.id, title: page.title, target: 'page', kind: page.kind,
        mime: null, sizeBytes: '64', storageBytes: '64', retainedVersions: 1, truncated: false,
        counts: { folders: 0, documents: 1, files: 0, spreadsheets: 0 },
        indexing: { indexed: 0, pending: 0, notIndexed: 1 }, createdBy: page.createdBy,
        ownIndexing: { state: 'not_indexed', reason: 'draft' }, canRetryIndexing: false,
        createdAt: page.createdAt, updatedAt: page.updatedAt, home: home(page),
        access: { mode: 'project', projectId, projectName: 'Hotel operations', memberCount: 1 }, taskId: null } } })
    })
    await context.route('**/api/v1/knowledge/directory/**' , async route => {
      const path = new URL(route.request().url()).pathname
      reads.push(path)
      if (state.refusedPageId && path.endsWith(`/pages/${state.refusedPageId}`)) {
        return route.fulfill({ status: 403, json: { error: { code: 'POLICY_DENIED', message: 'Access denied' } } })
      }
      const page = state.listedPages.find(item => path.endsWith(`/pages/${item.id}`))
      if (page) return route.fulfill({ json: { data: { page: documentListing([page])[0],
        home: home(page), listInSpace: true, shared: page.id === plainId ? shared(page) : null } } })
      const changedSpace = [state.otherSpace,state.extraSpace].find(space => space && path.endsWith(`/spaces/${space.id}`))
      if (changedSpace) return route.fulfill({ json: { data: {
        space: changedSpace, root: { ...changedSpace, spaceId: changedSpace.id }, rootKind: 'shared',
      } } })
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Page not found' } } })
    })
    const observer = await context.newPage()
    const project = await context.newPage()
    const errors = []
    for (const page of [observer,project]) {
      page.setDefaultTimeout(30_000)
      page.setDefaultNavigationTimeout(120_000)
      page.on('pageerror', error => errors.push(String(error)))
    }
    const current = page => page.locator('[data-phone-navigation-layer="current"]')
    const row = (page,id) => page.locator(`[data-finder-row="${id}"]:visible`).first()
    const capture = async (page,name) => {
      // Each observer is a separate tab; background tabs can freeze Web Animations at time zero.
      await page.bringToFront()
      await page.waitForTimeout(400)
      await page.screenshot({ path: resolve(output, `${revision}-${width}-${name}.png`),
        fullPage: true, animations: 'disabled' })
      console.log(`Captured ${revision} ${width} ${name}`)
    }
    const publish = (kind,id,extra = {}) => {
      const frame = JSON.stringify({ type: 'event', event: 'directory.updated',
        data: { kind,id,...extra }, ts: new Date().toISOString() })
      for (const socket of sockets) socket.send(frame)
    }
    try {
      await observer.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      await row(observer,folderId).waitFor()
      await project.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}?view=${width < 1024 ? 'columns' : 'tree'}`)
      await row(project,folderId).waitFor()
      if (!baseline) assert.ok(sockets.size > 0, 'real activity socket subscription is mounted')
      state.listedPages[0].title = 'Operations renamed elsewhere'
      publish('knowledge-page',folderId,{spaceId})
      if (!baseline) await row(observer,folderId).getByTitle('Operations renamed elsewhere', { exact: true }).waitFor()
      else await observer.waitForTimeout(350)
      const expectedFolder = baseline ? 'Hotel operations' : 'Operations renamed elsewhere'
      await row(project,folderId).getByTitle(expectedFolder, { exact: true }).waitFor()
      await capture(observer,'documents-tree-renamed')
      await capture(project,'project-docs-tree-renamed')
      const added = { ...state.listedPages[0], id: '84000000-0000-4000-8000-000000000099',
        title: 'Added on another device' }
      state.listedPages.push(added)
      publish('knowledge-page',added.id,{spaceId})
      if (!baseline) await Promise.all([row(observer,added.id).waitFor(), row(project,added.id).waitFor()])
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-tree-added')
      await capture(project,'project-docs-tree-added')
      // In-space moves repair both old and new parent branches with one row.
      const notes = state.listedPages.find(item => item.id === plainId)
      notes.parentPageId = null
      publish('knowledge-page',notes.id,{spaceId})
      if (!baseline) await Promise.all([row(observer,plainId).waitFor(), row(project,plainId).waitFor()])
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-tree-moved')
      await capture(project,'project-docs-tree-moved')
      // Deletion is an independent journey: both revisions begin with the victim loaded.
      await observer.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      await project.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}?view=${width < 1024 ? 'columns' : 'tree'}`)
      await Promise.all([row(observer,added.id).waitFor(), row(project,added.id).waitFor()])
      state.listedPages.splice(state.listedPages.findIndex(item => item.id === added.id),1)
      publish('knowledge-page',added.id,{spaceId})
      if (!baseline) await Promise.all([observer,project].map(page => row(page,added.id).waitFor({ state: 'hidden' })))
      await capture(observer,'documents-tree-deleted')
      await capture(project,'project-docs-tree-deleted')
      // Re-mount only between independent listing and Info journeys; live assertions above stayed mounted.
      await observer.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      await row(observer,plainId).waitFor()
      // Info's header used to retain the title captured when the menu opened.
      await row(observer,plainId).click({ button: 'right' })
      await observer.getByRole('menuitem', { name: 'Get Info' }).click()
      await observer.getByTestId('get-info-list').waitFor()
      notes.title = 'Notes renamed while info is open'
      publish('knowledge-page',plainId,{spaceId})
      if (!baseline) await observer.getByRole('dialog').getByRole('heading', { name: notes.title }).waitFor()
      else await observer.waitForTimeout(350)
      await capture(observer,'document-info-renamed')
      state.refusedPageId = plainId
      publish('knowledge-page',plainId,{spaceId})
      if (!baseline) await observer.getByRole('dialog').getByText('Couldn’t read this item’s details.').waitFor()
      else await observer.waitForTimeout(350)
      await capture(observer,'document-info-inaccessible')
      state.refusedPageId = null
      publish('knowledge-page',plainId,{spaceId})
      await observer.keyboard.press('Escape')
      const windowPage = await context.newPage()
      windowPage.setDefaultTimeout(30_000)
      windowPage.setDefaultNavigationTimeout(120_000)
      windowPage.on('pageerror', error => errors.push(String(error)))
      await windowPage.goto(`${ADMIN_URL}/documents/${spaceId}/${plainId}`)
      await windowPage.getByRole('heading', { name: notes.title, exact: true }).first().waitFor()
      notes.title = 'Notes renamed in a standalone window'
      publish('knowledge-page',plainId,{spaceId})
      if (!baseline) await windowPage.getByRole('heading', { name: notes.title, exact: true }).first().waitFor()
      else await windowPage.waitForTimeout(350)
      await capture(windowPage,'standalone-document-renamed')
      await windowPage.close()
      for (const [path,screen] of [['latest','latest-document-renamed'],['shared-with-me','shared-document-renamed']]) {
        await observer.goto(`${ADMIN_URL}/knowledge-base/${path}?view=columns`)
        await current(observer).getByTitle(notes.title, { exact: true }).first().waitFor()
        notes.title = path === 'latest' ? 'Updated notes in Latest' : 'Updated notes shared with me'
        publish('knowledge-page',plainId,{spaceId})
        if (!baseline) await current(observer).getByTitle(notes.title, { exact: true }).first().waitFor()
        else await observer.waitForTimeout(350)
        await capture(observer,screen)
      }
      await observer.goto(`${ADMIN_URL}/knowledge-base?view=columns`)
      await current(observer).getByTitle('Shared Documents', { exact: true }).first().waitFor()
      state.otherSpace.name = 'Shared folder renamed elsewhere'
      publish('knowledge-space',otherSpaceId)
      if (!baseline) {
        await current(observer).getByTitle('Shared folder renamed elsewhere', { exact: true }).first().waitFor()
      }
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-root-renamed')
      const newSpaceId = '84000000-0000-4000-8000-000000000088'
      state.extraSpace = { ...state.otherSpace, id: newSpaceId, spaceId: newSpaceId,
        name: 'Shared folder added elsewhere' }
      publish('knowledge-space',newSpaceId)
      if (!baseline) await current(observer).getByTitle(state.extraSpace.name, { exact: true }).first().waitFor()
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-root-added')
      await observer.goto(`${ADMIN_URL}/knowledge-base?view=columns`)
      await current(observer).getByTitle(state.extraSpace.name, { exact: true }).first().waitFor()
      state.extraSpace = null
      publish('knowledge-space',newSpaceId)
      if (!baseline) await current(observer).getByTitle('Shared folder added elsewhere', { exact: true }).waitFor({ state: 'hidden' })
      await capture(observer,'documents-root-deleted')
      assert.equal(errors.length,0,errors.join('\n'))
      if (!baseline) assert.ok(reads.every(path => /\/directory\/(pages|spaces)\/[^/]+$/.test(path)))
      results.push({ width, revision, exactMetadataReads: reads.length, errors })
    } catch (error) {
      await capture(observer,'failure').catch(() => undefined)
      await capture(project,'project-failure').catch(() => undefined)
      await writeFile(resolve(output, `${revision}-${width}-failure.json`), JSON.stringify({
        error: String(error), stack: error.stack, errors, observerUrl: observer.url(), projectUrl: project.url(),
        body: await observer.locator('body').innerText().catch(() => ''),
        projectBody: await project.locator('body').innerText().catch(() => ''), reads,
      },null,2))
      throw error
    } finally { await context.close() }
  }
  await writeFile(resolve(output, `${revision}-results.json`),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results))
} finally { await browser.close(); await stopProcess(server) }
