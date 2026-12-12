import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL, API_URL, REPO_ROOT } from '../navigation/lib/config.mjs'
import { seedKnowledgeAgent } from '../navigation/lib/agent-seed.mjs'
import { call, seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

// Real API, storage and Knowledge surfaces; no route mocks. The worker DB gate
// separately proves the compose save and completion frame that create this file.
const markdown = '# UK Hotel Linen Laundry Services\n\n| Provider | Service |\n|---|---|\n| Test laundry | Linen hire |\n'
const filename = 'UK Hotel Linen Laundry Services — Short Comparison.md'
const screenshots = resolve(REPO_ROOT, 'e2e/screenshots/document-recovery')
let api, admin, browser, seed, created, saved, message, journeyError, activePage
try {
  api = await startApi({ reuseExisting: false })
  assert.equal((await fetch(`${API_URL}/api/health`)).status, 200)
  seed = await seedTeam(api)
  created = await seedKnowledgeAgent(seed)
  const spaceId = created.documents.space.id
  const form = new FormData()
  form.set('file', new Blob([markdown], { type: 'text/markdown' }), filename)
  const upload = await fetch(`${API_URL}/api/v1/knowledge/spaces/${spaceId}/files`, {
    method: 'POST', headers: { authorization: `Bearer ${seed.token}` }, body: form,
  })
  assert.equal(upload.status, 201)
  saved = (await upload.json()).data
  saved = await call(`/api/v1/knowledge/pages/${saved.id}/publish`, {
    body: { expectedVersionId: saved.latestVersion.id }, method: 'POST', token: seed.token,
  })
  assert.equal(saved.status, 'published')
  const canonical = `/knowledge-base/spaces/${spaceId}?pageId=${saved.id}`
  const previousLink = `/knowledge-base/pages/${saved.id}`
  const bytes = await fetch(`${API_URL}/api/v1/knowledge/pages/${saved.id}/versions/${saved.publishedVersionId}/download`, {
    headers: { authorization: `Bearer ${seed.token}` },
  })
  assert.equal(bytes.status, 200)
  assert.equal(await bytes.text(), markdown)
  assert.equal(decodeURIComponent(bytes.headers.get('content-disposition').split("filename*=UTF-8''")[1]), filename)
  const sent = await call(`/api/v1/messaging/threads/${seed.channels[0].defaultThreadId}/messages`, {
    body: { content: `[Open saved research](${canonical})` }, method: 'POST', token: seed.token,
  })
  message = sent.message
  admin = await startAdmin({ reuseExisting: false })
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  browser = await launchBrowser()
  await mkdir(screenshots, { recursive: true })
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const context = await browser.newContext({ viewport })
    await context.addInitScript((token) => localStorage.setItem('nessie.admin.token', token), seed.token)
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('document-recovery browser error', error))
    page.on('console', (entry) => {
      if (entry.type() === 'error') console.error('document-recovery console error', entry.text())
    })
    activePage = page
    page.setDefaultTimeout(30_000)
    page.setDefaultNavigationTimeout(120_000)
    const layer = page.locator('[data-phone-navigation-layer="current"]')
    const preview = layer.getByTestId('markdown-file-preview')
    await page.goto(`${ADMIN_URL}/knowledge-base/agents/${created.agent.id}`, { waitUntil: 'domcontentloaded' })
    await layer.locator(`[data-finder-row="${saved.id}"]`).first().click({ timeout: 60_000 })
    await preview.getByRole('cell', { name: 'Test laundry', exact: true }).waitFor()
    await page.screenshot({ path: resolve(screenshots, `agent-folder-${viewport.width}.png`), fullPage: true })
    for (const [label, path] of [['canonical', canonical], ['saved-bookmark', previousLink]]) {
      await page.goto(`${ADMIN_URL}${path}`, { waitUntil: 'domcontentloaded' })
      await preview.getByRole('cell', { name: 'Test laundry', exact: true }).waitFor()
      assert.equal(await page.getByText('Preview unavailable').count(), 0)
      await page.screenshot({ path: resolve(screenshots, `${label}-${viewport.width}.png`), fullPage: true })
    }
    await page.goto(`${ADMIN_URL}/channels/${seed.channels[0].id}/threads/${seed.channels[0].defaultThreadId}`, {
      waitUntil: 'domcontentloaded',
    })
    const popupPromise = context.waitForEvent('page')
    await layer.getByRole('link', { name: 'Open saved research', exact: true }).click()
    const popup = await popupPromise
    await popup.getByTestId('markdown-file-preview').getByRole('cell', { name: 'Test laundry', exact: true }).waitFor()
    await popup.screenshot({ path: resolve(screenshots, `chat-doorway-${viewport.width}.png`), fullPage: true })
    await context.close()
    console.log(`document-recovery: folder, canonical, saved bookmark, chat doorway passed at ${viewport.width}px`)
  }
} catch (error) {
  journeyError = error
  if (activePage && !activePage.isClosed()) {
    await activePage.screenshot({ path: resolve(screenshots, 'failure.png'), fullPage: true })
    console.error('document-recovery visible failure:', await activePage.locator('body').innerText())
  }
  throw error
} finally {
  try {
    await browser?.close()
    const paths = [
      message && `/api/v1/messaging/threads/${seed.channels[0].defaultThreadId}/messages/${message.id}`,
      saved && `/api/v1/knowledge/pages/${saved.id}`,
      created && `/api/v1/agents/${created.agent.id}`,
    ].filter(Boolean)
    const cleanupErrors = []
    for (const path of paths) {
      try { await call(path, { method: 'DELETE', token: seed.token }) }
      catch (error) { cleanupErrors.push(error) }
    }
    if (cleanupErrors.length) {
      if (journeyError) console.error('document-recovery cleanup errors', cleanupErrors)
      else throw new AggregateError(cleanupErrors, 'document-recovery cleanup failed')
    }
  } finally {
    await stopProcess(admin)
    await stopProcess(api)
    console.log('document-recovery: owned servers stopped')
  }
}
