#!/usr/bin/env node
import assert from 'node:assert/strict'
import { withDocumentMcpWriter } from '../../../api/test/document-window-mcp-writer.mjs'
import { verifyAgentEdit, verifyChatBesideFile, verifyChatOnPhone } from './agent-edit.mjs'
import { verifyRemoteWindow } from './remote-window.mjs'
import { verifyTwoPeople } from './two-people.mjs'
import { chooseHtmlView, htmlCode, replacePreviewLine } from './workbench.mjs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ADMIN_URL as adminUrl, API_URL as apiUrl } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

// Screenshots are evidence for a pull request and stay outside the checkout.
const shots = resolve(process.env.KNOWLEDGE_HTML_SHOTS_DIR || join(homedir(), '.nessie', 'testing', 'knowledge-html'))
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required')

const main = async () => {
  const storage = await mkdtemp(resolve(tmpdir(), 'nessie-document-window-'))
  process.env.NESSIE_STORAGE_LOCAL_PATH = storage
  let api
  let admin
  let browser
  try {
    api = await startApi({ reuseExisting: false, readyTimeoutMs: 420_000 })
    admin = await startAdmin({ reuseExisting: false, readyTimeoutMs: 420_000 })
    const { project, token } = await seedTeam(api)
    const call = async (path, init = {}) => {
      const response = await fetch(`${apiUrl}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } })
      const payload = await response.json()
      if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(payload)}`)
      return payload.data
    }
    const upload = async (spaceId, name, mime, bytes, parentPageId) => {
      const form = new FormData()
      form.append('file', new Blob([bytes], { type: mime }), name)
      const suffix = parentPageId ? `?parentPageId=${parentPageId}` : ''
      return call(`/api/v1/knowledge/spaces/${spaceId}/files${suffix}`, { method: 'POST', body: form })
    }
    const space = await call('/api/v1/knowledge/spaces', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `HTML QA ${Date.now()}`, projectId: project.id }),
    })
    const folder = await call(`/api/v1/knowledge/spaces/${space.id}/pages`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'assets', kind: 'folder' }),
    })
    await upload(space.id, 'report.css', 'text/css', 'h1 { color: rgb(20, 100, 30); }', folder.id)
    const original = '<!DOCTYPE html><html><head><title>Report</title><link rel="stylesheet" href="assets/report.css"><script>parent.document.body.dataset.injected="yes"</script></head><body><h1>Report title</h1><p>Original text</p><button onclick="counter()">Count</button><script>function counter(){document.querySelector("button").textContent="1"}</script></body></html>'
    const html = await upload(space.id, 'report.html', 'text/html', original)
    browser = await launchBrowser()
    const page = await browser.newPage({ viewport: { width: 1280, height: 665 } })
    const reportLoadError = error => console.error('Documents startup:', error.message)
    page.on('pageerror', reportLoadError)
    await page.addInitScript((value) => {
      if (window === window.top) localStorage.setItem('nessie.admin.token', value)
    }, token)
    await page.goto(`${adminUrl}/knowledge-base/spaces/${space.id}?pageId=${html.id}&htmlView=split`, { waitUntil: 'commit' })
    const detail = page.frameLocator('[data-testid="html-file-detail"]')
    await detail.locator('h1').waitFor({ timeout: 180_000 })
    // Load the lazy editor before the first write so Vite's dependency scan cannot reload an active edit.
    await htmlCode(page).waitFor({ timeout: 180_000 })
    await chooseHtmlView(page, 'preview')
    page.off('pageerror', reportLoadError)
    assert.equal(await detail.locator('h1').evaluate((node) => getComputedStyle(node).color), 'rgb(20, 100, 30)', 'nested CSS resolves')
    assert.equal(await page.locator('body').getAttribute('data-injected'), null, 'uploaded script cannot reach Nessie')
    await page.getByRole('button', { name: 'Preview HTML' }).click()
    await page.frameLocator('[data-testid="html-file-preview"]').locator('h1').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: /Close/ }).click()
    const nextVersion = async (after) => {
      let latest
      for (let attempt = 0; attempt < 40; attempt += 1) {
        latest = await call(`/api/v1/knowledge/pages/${html.id}`)
        if (latest.latestVersion.draftRevision > after) break
        await new Promise((done) => setTimeout(done, 250))
      }
      assert.ok(latest.latestVersion.draftRevision > after, `draft did not advance after revision ${after}`)
      const bytes = await (await fetch(`${apiUrl}/api/v1/knowledge/pages/${html.id}/versions/${latest.latestVersion.id}/download`, { headers: { authorization: `Bearer ${token}` } })).text()
      return { bytes, latest }
    }
    await mkdir(shots, { recursive: true })
    await page.screenshot({ path: join(shots, 'pane-preview.png') })
    // Nothing is saved by hand: text edited on the page saves itself once the typing rests.
    assert.equal(await page.getByRole('button', { name: 'Save version' }).count(), 0)
    await page.getByRole('button', { name: 'Edit text' }).click()
    const [written] = await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/file-version')),
      replacePreviewLine(page, detail.locator('body[contenteditable=true] p'), 'Edited visually'),
    ])
    await detail.getByText('Edited visually', { exact: true }).waitFor()
    assert.equal(written.status(), 201, await written.text())
    const visual = await nextVersion(html.latestVersion.draftRevision ?? 0)
    assert.equal(visual.latest.latestVersion.id, html.latestVersion.id, 'visual edit keeps the draft ID')
    assert.equal(visual.latest.latestVersion.draftRevision, (html.latestVersion.draftRevision ?? 0) + 1)
    assert.match(visual.bytes, /assets\/report\.css/, 'stylesheet link survives save')
    assert.match(visual.bytes, /onclick="counter\(\)"/)
    assert.match(visual.bytes, /function counter\(\)/)
    assert.match(visual.bytes, /Edited visually/, 'edited body survives save')

    // The code editor beside the page: find and replace, saved as it rests.
    await chooseHtmlView(page, 'split')
    await htmlCode(page).click()
    await page.locator('.cm-content').evaluate((node) => { node.dataset.opened = 'once' })
    await page.keyboard.press('ControlOrMeta+f')
    await page.getByPlaceholder('Find', { exact: true }).pressSequentially('Report title')
    await page.getByPlaceholder('Replace', { exact: true }).pressSequentially('Report title, edited in code')
    await page.getByRole('button', { name: 'Replace all' }).click()
    await detail.getByText('Report title, edited in code').waitFor()
    await page.screenshot({ path: join(shots, 'pane-side-by-side.png') })
    const { bytes, latest: saved } = await nextVersion(visual.latest.latestVersion.draftRevision)
    assert.equal(saved.latestVersion.id, visual.latest.latestVersion.id)
    assert.ok(saved.latestVersion.draftRevision > visual.latest.latestVersion.draftRevision, 'the code edit is saved')
    // Preview and Code both edit the active draft.
    assert.equal(saved.latestVersion.versionNumber, visual.latest.latestVersion.versionNumber)
    assert.match(bytes, /Report title, edited in code/, 'code edit is what was saved')
    assert.match(bytes, /Edited visually/)
    assert.match(bytes, /function counter\(\)/)
    // The listing catches up with the save, and the editor that made it is not reloaded.
    await page.getByText(`Version ${saved.latestVersion.versionNumber}`, { exact: true }).waitFor()
    assert.equal(await page.locator('.cm-content').getAttribute('data-opened'), 'once', 'a save keeps the editor')
    await page.screenshot({ path: join(shots, 'pane-after-save.png') })
    await withDocumentMcpWriter(apiUrl, call, mcp =>
      verifyRemoteWindow({ browser, adminUrl, call, token, space, html, saved, mcp }))
    await verifyTwoPeople({ browser, ownerToken: token, projectId: project.id, shots, spaceId: space.id })
    await page.reload({ waitUntil: 'commit' })
    await detail.locator('h1').waitFor({ timeout: 180_000 })
    await verifyChatBesideFile({ call, html, page, shots })
    // Asking the designer needs a model that answers; nothing above does.
    if (process.env.NESSIE_MODEL_BASE_URL) {
      const download = async versionId => (await fetch(
        `${apiUrl}/api/v1/knowledge/pages/${html.id}/versions/${versionId}/download`,
        { headers: { authorization: `Bearer ${token}` } })).text()
      await verifyAgentEdit({ call, download, html, page, shots })
    }
    await verifyChatOnPhone({ page, shots })
    console.log('knowledge-html e2e: passed')
  } finally {
    await browser?.close()
    await stopProcess(admin)
    await stopProcess(api)
    await rm(storage, { recursive: true, force: true })
  }
}
await main()
