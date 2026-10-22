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
    const { documentFixture: state } = await installDocumentFixtures(context, { liveUpdates: true })
    const sockets = new Set()
    await context.routeWebSocket('**/api/activity*', socket => {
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
      rootKind: 'personal', projectId, projectName: 'Hotel operations', ownerAgentId: null,
      parentPath: page.parentPageId ? [{ id: folderId, title: state.listedPages[0].title },
        ...(page.parentPageId === nestedId ? [{ id: nestedId, title: 'Laundry' }] : [])] : [] })
    await context.route('**/api/knowledge-base/directory/**', async route => {
      const path = new URL(route.request().url()).pathname
      reads.push(path)
      const page = state.listedPages.find(item => path.endsWith(`/pages/${item.id}`))
      if (page) return route.fulfill({ json: { data: { page: documentListing([page])[0],
        home: home(page), listInSpace: true, shared: null } } })
      if (path.endsWith(`/spaces/${otherSpaceId}`)) return route.fulfill({ json: { data: {
        space: state.otherSpace, root: state.otherSpace, rootKind: 'shared',
      } } })
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Page not found' } } })
    })
    const observer = await context.newPage()
    const project = await context.newPage()
    const errors = []
    for (const page of [observer,project]) {
      page.setDefaultTimeout(30_000)
      page.on('pageerror', error => errors.push(String(error)))
    }
    const current = page => page.locator('[data-phone-navigation-layer="current"]')
    const row = (page,id) => current(page).locator(`[data-finder-row="${id}"]`).first()
    const capture = (page,name) => page.screenshot({ path: resolve(output, `${revision}-${width}-${name}.png`),
      fullPage: true, animations: 'disabled' })
    const publish = (kind,id,extra = {}) => {
      const frame = JSON.stringify({ type: 'event', event: 'directory.updated',
        data: { kind,id,...extra }, ts: new Date().toISOString() })
      for (const socket of sockets) socket.send(frame)
    }
    try {
      await observer.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      await row(observer,folderId).waitFor()
      await project.goto(`${ADMIN_URL}/projects/${projectId}/docs/spaces/${spaceId}?view=tree`)
      await row(project,folderId).waitFor()
      assert.ok(sockets.size > 0, 'real activity socket subscription is mounted')
      state.listedPages[0].title = 'Operations renamed elsewhere'
      publish('knowledge-page',folderId,{spaceId})
      if (!baseline) await row(observer,folderId).getByText('Operations renamed elsewhere', { exact: true }).waitFor()
      else await observer.waitForTimeout(350)
      const expectedFolder = baseline ? 'Hotel operations' : 'Operations renamed elsewhere'
      assert.equal((await row(project,folderId).innerText()).includes(expectedFolder),true)
      await capture(observer,'documents-tree-renamed')
      await capture(project,'project-docs-tree-renamed')
      const added = { ...state.listedPages[0], id: '84000000-0000-4000-8000-000000000099',
        title: 'Added on another device' }
      state.listedPages.push(added)
      publish('knowledge-page',added.id,{spaceId})
      if (!baseline) await row(observer,added.id).waitFor()
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-tree-added')
      await capture(project,'project-docs-tree-added')
      // In-space moves repair both old and new parent branches with one row.
      const notes = state.listedPages.find(item => item.id === plainId)
      notes.parentPageId = null
      publish('knowledge-page',notes.id,{spaceId})
      if (!baseline) await row(observer,plainId).waitFor()
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-tree-moved')
      await capture(project,'project-docs-tree-moved')
      state.listedPages.splice(state.listedPages.findIndex(item => item.id === added.id),1)
      publish('knowledge-page',added.id,{spaceId})
      if (!baseline) await row(observer,added.id).waitFor({ state: 'hidden' })
      await capture(observer,'documents-tree-deleted')
      await capture(project,'project-docs-tree-deleted')
      await observer.goto(`${ADMIN_URL}/knowledge-base?view=columns`)
      await current(observer).getByText('Shared Documents', { exact: true }).first().waitFor()
      state.otherSpace.name = 'Shared folder renamed elsewhere'
      publish('knowledge-space',otherSpaceId)
      if (!baseline) {
        await current(observer).getByText('Shared folder renamed elsewhere', { exact: true }).first().waitFor()
      }
      else await observer.waitForTimeout(350)
      await capture(observer,'documents-root-renamed')
      assert.equal(errors.length,0,errors.join('\n'))
      if (!baseline) assert.ok(reads.every(path => /\/directory\/(pages|spaces)\/[^/]+$/.test(path)))
      results.push({ width, revision, exactMetadataReads: reads.length, errors })
    } finally { await context.close() }
  }
  await writeFile(resolve(output, `${revision}-results.json`),JSON.stringify(results,null,2))
  console.log(JSON.stringify(results))
} finally { await browser.close(); await stopProcess(server.child) }
