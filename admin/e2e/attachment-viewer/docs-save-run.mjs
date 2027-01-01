import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'

const evidence = resolve(process.env.ATTACHMENT_DOCS_EVIDENCE_DIR || 'e2e/screenshots/attachment-docs')
const id = (n) => `20000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const personal = { spaceId: id(1), name: 'My Documents', canWrite: true, canManageAccess: true,
  visibility: 'private', writeRestricted: false, ownerAgentId: null, projectId: id(4),
  projectName: null, updatedAt: '2026-10-20T12:00:00Z' }
const folder = { id: id(2), spaceId: personal.spaceId, title: 'Code notes', summary: null, metadata: null,
  kind: 'folder', parentPageId: null, position: 0, status: 'published', labels: [], latestVersion: null,
  publishedVersion: null, publishedVersionId: null, childPageIds: [], revision: 0,
  organizationId: id(5), projectId: id(4), visibility: 'private', sensitivityTier: 'normal', taskId: null,
  createdBy: id(6), deletedAt: null, createdAt: personal.updatedAt, updatedAt: personal.updatedAt,
  sourceRef: 'fixture', visibilityReason: 'private', policyChainTrace: [] }

process.env.NESSIE_ATTACHMENT_VIEWER_E2E_FIXTURE = '1'
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
try {
  await mkdir(evidence, { recursive: true })
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width !== 1280 })
    let mode = 'retry'
    let posts = []
    let roots = 0
    const errors = []
    await context.route('**/api/**', async (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/root')) {
        roots += 1
        const root = { myDocuments: { ...personal, canWrite: mode !== 'empty' }, projects: [],
          shared: [], agentHomes: [], sharedTruncated: false, agentHomesTruncated: false, sharedWithMeCount: 0 }
        return route.fulfill({ json: { data: root } })
      }
      if (path.endsWith('/page-summaries')) return route.fulfill({ json: { data: [folder] } })
      if (path.endsWith('/save-to-docs')) {
        assert.equal(request.method(), 'POST')
        assert.equal(request.headers().authorization, 'Bearer attachment-docs-fixture')
        posts.push(request.postDataJSON())
        if (mode === 'retry' && posts.length === 1) return route.fulfill({ status: 503,
          json: { error: { code: 'UNAVAILABLE', message: 'Try again' } } })
        return route.fulfill({ status: 201,
          json: { data: { pageId: id(3), spaceId: personal.spaceId,
            path: `/knowledge-base/spaces/${personal.spaceId}?pageId=${id(3)}` } } })
      }
      return route.fulfill({ contentType: 'text/plain', body: 'const answer = 42;\n'.repeat(4_000) })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(30_000)
    page.on('pageerror', (error) => errors.push(String(error)))
    const chatUrl = `${ADMIN_URL}/e2e/attachment-viewer/docs-save.html`
    // Let a cold Vite instance build the fixture before timing user interactions.
    await page.goto(chatUrl, { waitUntil: 'domcontentloaded', timeout: 120_000 })
    const chatFile = page.getByRole('button', { name: 'View pasted-text.txt', exact: true })
    await chatFile.waitFor({ timeout: 120_000 })
    if (width === 1280) await chatFile.click(); else await chatFile.tap()
    const viewer = page.getByTestId('attachment-viewer')
    const action = viewer.getByRole('button', { name: 'Save to Docs', exact: true })
    await action.waitFor()
    assert.equal(roots, 0, 'file viewing must not eagerly list Docs folders')
    const hitbox = await action.boundingBox()
    assert.ok(Math.round(hitbox.height) >= 44, `Save to Docs target is ${hitbox.height}px high`)
    if (width === 1280) await action.click(); else await action.tap()
    const picker = page.getByRole('dialog', { name: 'Choose a Docs folder', exact: true })
    await picker.getByRole('button', { name: 'Expand My Documents', exact: true }).click()
    await picker.getByRole('button', { name: 'Code notes', exact: true }).click()
    await picker.getByText('Anyone who can read this folder can open the copy.', { exact: true }).waitFor()
    await page.screenshot({ path: resolve(evidence, `${width}-folder.png`) })
    await picker.getByRole('button', { name: 'Save here', exact: true }).click()
    await picker.getByRole('alert').getByText('Could not save this file. Try again.', { exact: true }).waitFor()
    await picker.getByRole('button', { name: 'Cancel', exact: true }).click()
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    await chatFile.click()
    await action.click()
    await picker.getByRole('button', { name: 'Expand My Documents', exact: true }).click()
    await picker.getByRole('button', { name: 'Code notes', exact: true }).click()
    await picker.getByRole('button', { name: 'Save here', exact: true }).click()
    await viewer.getByRole('status').filter({ hasText: 'Saved to Docs' }).waitFor({ state: 'attached' })
    const openCopy = viewer.getByRole('button', { name: 'Open saved copy', exact: true })
    await openCopy.waitFor()
    assert.equal(posts.length, 2)
    assert.deepEqual(posts[1], posts[0], 'retry keeps the same source, folder and durable creation key')
    assert.equal(posts[0].spaceId, personal.spaceId)
    assert.equal(posts[0].parentPageId, folder.id)
    assert.equal('content' in posts[0], false)
    assert.equal(await viewer.locator('pre').count(), 1, 'saving keeps the chat viewer open')
    await page.screenshot({ path: resolve(evidence, `${width}-saved.png`) })
    await openCopy.click()
    await page.waitForURL(`${ADMIN_URL}/knowledge-base/spaces/${personal.spaceId}?pageId=${id(3)}`)
    await viewer.waitFor({ state: 'detached' })
    await page.goBack()
    await page.waitForURL(chatUrl)
    assert.equal(posts.length, 2, 'opening the saved copy and returning does not repeat the save')
    mode = 'empty'
    await page.reload()
    await chatFile.click()
    await action.click()
    await picker.getByText('No folders you can save to.', { exact: true }).waitFor()
    assert.equal(await picker.getByRole('button', { name: 'Save here', exact: true }).isDisabled(), true)
    await page.screenshot({ path: resolve(evidence, `${width}-empty.png`) })
    await page.keyboard.press('Escape')
    assert.equal(await viewer.count(), 1, 'Escape closes the folder picker before the file viewer')
    await viewer.getByRole('button', { name: 'Close preview', exact: true }).click()
    await page.getByRole('button', { name: 'Open existing Docs file', exact: true }).click()
    await viewer.waitFor()
    assert.equal(await viewer.getByRole('button', { name: 'Save to Docs', exact: true }).count(), 0)
    assert.deepEqual(errors, [])
    await context.close()
    console.log(`PASS Save to Docs ${width}: audience, nested destination, retry identity, open copy, Back, empty writer list, Docs exclusion`)
  }
  console.log(`Evidence: ${evidence}`)
} finally { await browser.close(); await stopProcess(server) }
