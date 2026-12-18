#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { ADMIN_URL as adminUrl, API_URL as apiUrl } from '../navigation/lib/config.mjs'
import { seedTeam } from '../navigation/lib/seed.mjs'
import { startAdmin, startApi, stopProcess } from '../navigation/lib/servers.mjs'

// The shared harness owns this worktree's ports (AGENTS.md → "Ports"), the
// API's local-mode environment and the first sign-in, so this suite starts the
// same servers every other browser journey does.
const root = resolve(import.meta.dirname, '..', '..', '..')
const screenshots = process.env.KNOWLEDGE_MARKDOWN_SCREENSHOTS ?? resolve(root, 'e2e', 'screenshots', 'knowledge-markdown')
const screenshot = resolve(screenshots, 'canonical-flow.png')
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required')

const main = async () => {
  let api
  let admin
  let browser
  try {
    api = await startApi({ reuseExisting: false })
    const seed = await seedTeam(api)
    admin = await startAdmin({ reuseExisting: false })
    console.log('knowledge-markdown e2e: services ready')
    const { token } = seed
    const call = async (path, init = {}) => {
      const response = await fetch(`${apiUrl}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, ...init.headers } })
      const payload = await response.json()
      if (!response.ok) throw new Error(`${response.status} ${JSON.stringify(payload)}`)
      return payload.data
    }
    const project = seed.project
    const space = await call('/api/v1/knowledge/spaces', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: `Markdown QA ${Date.now()}`, projectId: project.id }) })
    browser = await launchBrowser()
    const openPage = async () => {
      const page = await browser.newPage()
      page.setDefaultNavigationTimeout(120_000)
      await page.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
      return page
    }
    const page = await openPage()
    await page.goto(`${adminUrl}/knowledge-base/spaces/${space.id}`, { waitUntil: 'domcontentloaded' })
    await page.getByText(space.name).first().waitFor()
    await page.locator('input[type=file]').setInputFiles({ name: 'entry.md', mimeType: 'text/markdown', buffer: Buffer.from('# Canonical\n\nfirst') })
    await page.getByText('entry.md').first().waitFor()
    let node
    for (let attempt = 0; attempt < 40 && !node; attempt += 1) {
      node = (await call(`/api/v1/knowledge/spaces/${space.id}/pages`)).find((entry) => entry.title === 'entry.md')
      if (!node) await new Promise((done) => setTimeout(done, 250))
    }
    assert.ok(node, 'upload creates a file node')
    console.log('knowledge-markdown e2e: upload created node')
    const fileRoute = `${adminUrl}/knowledge-base/spaces/${space.id}?pageId=${node.id}`
    const openMarkdownEditor = async (editorPage) => {
      await editorPage.goto(fileRoute, { waitUntil: 'domcontentloaded' })
      await editorPage.getByText(space.name).first().waitFor()
      await editorPage.getByTestId('markdown-file-preview').waitFor()
      await editorPage.getByRole('button', { name: 'Edit' }).click()
      await editorPage.getByRole('textbox', { name: 'Markdown source' }).waitFor()
    }
    const latestAfter = async (predicate, label) => {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const current = await call(`/api/v1/knowledge/pages/${node.id}`)
        if (predicate(current)) return current
        await new Promise((done) => setTimeout(done, 250))
      }
      throw new Error(label)
    }
    const hashOf = (text) => createHash('sha256').update(text).digest('hex')
    await openMarkdownEditor(page)
    // The dialog saves as it is typed: no Save new version, no Cancel.
    assert.equal(await page.getByRole('button', { name: 'Save new version' }).count(), 0)
    const source = page.getByRole('textbox', { name: 'Markdown source' })
    await source.fill('# Canonical\n\nchang')
    const first = await latestAfter((current) =>
      current.latestVersion.sourceContentHash === hashOf('# Canonical\n\nchang'), 'a pause in typing autosaves')
    await source.fill('# Canonical\n\nchanged')
    await source.blur()
    let saved = await latestAfter((current) => current.latestVersion.sourceContentHash
      === hashOf('# Canonical\n\nchanged'), 'leaving the field autosaves')
    const versions = await call(`/api/v1/knowledge/pages/${node.id}/versions`)
    assert.deepEqual([...new Set(versions.map((version) => version.versionNumber))], [1])
    assert.equal(saved.latestVersion.id, first.latestVersion.id)
    assert.equal(saved.latestVersion.draftRevision, first.latestVersion.draftRevision + 1)
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByText('changed').waitFor()
    saved = await call(`/api/v1/knowledge/pages/${node.id}`)
    assert.equal(saved.latestVersion.id, first.latestVersion.id, 'closing the editor keeps the same draft')
    const bytes = await (await fetch(`${apiUrl}/api/v1/knowledge/pages/${node.id}/versions/${saved.latestVersion.id}/download`, { headers: { authorization: `Bearer ${token}` } })).text()
    assert.equal(bytes, '# Canonical\n\nchanged')
    assert.equal(saved.latestVersion.body, '<h1>Canonical</h1>\n<p>changed</p>\n')
    assert.equal(saved.latestVersion.sourceContentHash, createHash('sha256').update(bytes).digest('hex'))
    console.log('knowledge-markdown e2e: canonical bytes, body, and hash match')
    await call(`/api/v1/knowledge/pages/${node.id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'renamed-without-extension', expectedRevision: saved.revision }) })
    await page.goto(fileRoute, { waitUntil: 'domcontentloaded' })
    await page.getByTestId('markdown-file-preview').waitFor()
    assert.equal(await page.getByTestId('markdown-file-preview').textContent(), 'Canonical\nchanged')
    console.log('knowledge-markdown e2e: renamed file reopens as Markdown')

    // These dialogs both pin the same version before either write happens. The
    // second is deliberately stale, so this proves the XHR multipart
    // `baseVersionId` contract as a person experiences it.
    const staleEditor = await openPage()
    await page.getByRole('button', { name: 'Edit' }).click()
    await page.getByRole('textbox', { name: 'Markdown source' }).waitFor()
    await openMarkdownEditor(staleEditor)
    await page.getByRole('textbox', { name: 'Markdown source' }).fill('# Canonical\n\nnewer version')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await page.getByText('newer version').waitFor()
    await latestAfter((current) => current.latestVersion.body === '<h1>Canonical</h1>\n<p>newer version</p>\n',
      'the first editor\'s save lands')
    const stale = staleEditor.getByRole('textbox', { name: 'Markdown source' })
    await stale.fill('# Canonical\n\nstale draft')
    await stale.blur()
    await staleEditor.getByRole('dialog').getByText('Updated by someone else just now').waitFor()
    console.log('knowledge-markdown e2e: stale UI save was rejected')
    for (let attempt = 0; attempt < 80; attempt += 1) {
      if (await stale.inputValue() === '# Canonical\n\nnewer version') break
      await new Promise((done) => setTimeout(done, 250))
    }
    assert.equal(await stale.inputValue(), '# Canonical\n\nnewer version',
      'a refused save reloads the newest version into the editor')
    const afterConflict = await call(`/api/v1/knowledge/pages/${node.id}`)
    assert.equal(afterConflict.latestVersion.body, '<h1>Canonical</h1>\n<p>newer version</p>\n')
    assert.equal(
      afterConflict.latestVersion.sourceContentHash,
      createHash('sha256').update('# Canonical\n\nnewer version').digest('hex'),
      'the stale editor does not overwrite the newer version',
    )
    await mkdir(screenshots, { recursive: true })
    await staleEditor.screenshot({ path: screenshot, fullPage: true })

    await page.goto(`${adminUrl}/knowledge-base/spaces/${space.id}`, { waitUntil: 'domcontentloaded' })
    await page.locator('[data-finder-tree-row], [data-finder-row]')
      .filter({ hasText: 'renamed-without-extension' }).filter({ visible: true }).first().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Publish', exact: true }).click()
    const published = await latestAfter((current) => current.publishedVersionId === afterConflict.latestVersion.id,
      'the Finder publishes the reviewed draft')
    assert.equal(published.publishedVersion.versionNumber, 1)

    await openMarkdownEditor(page)
    await page.getByRole('textbox', { name: 'Markdown source' }).fill('# Canonical\n\nafter publishing')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    const next = await latestAfter((current) =>
      current.latestVersion.sourceContentHash === hashOf('# Canonical\n\nafter publishing'), 'a new draft saves')
    assert.equal(next.latestVersion.versionNumber, 2)
    assert.equal(next.publishedVersionId, published.publishedVersion.id)
    assert.equal(next.publishedVersion.sourceContentHash, afterConflict.latestVersion.sourceContentHash)
    console.log('knowledge-markdown e2e: Finder published v1 and the next edit opened v2')
    console.log('knowledge-markdown e2e: passed')
  } finally {
    await browser?.close()
    await stopProcess(admin)
    await stopProcess(api)
    console.log('knowledge-markdown e2e: owned servers stopped')
  }
}
await main()
