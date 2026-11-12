#!/usr/bin/env node
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright-core'

const root = resolve(import.meta.dirname, '..', '..', '..')
const apiUrl = `http://localhost:${process.env.NESSIE_API_PORT ?? '5454'}`
const adminUrl = `http://localhost:${process.env.NESSIE_ADMIN_PORT ?? '5455'}`
const screenshot = resolve(root, 'e2e', 'screenshots', 'knowledge-html', 'after.png')
const capture = process.argv.includes('--capture')
const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error('DATABASE_URL is required')

const waitFor = async (url, ready) => {
  const deadline = Date.now() + 120_000
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      if (await ready(response)) return
    } catch { /* poll */ }
    await new Promise((done) => setTimeout(done, 250))
  }
  throw new Error(`${url} did not become ready`)
}
const start = (filter) => {
  const windows = process.platform === 'win32'
  return spawn(
    windows ? (process.env.ComSpec ?? 'cmd.exe') : 'pnpm',
    windows ? ['/d', '/s', '/c', `pnpm.cmd --filter ${filter} dev`] : ['--filter', filter, 'dev'],
    {
      cwd: root,
      detached: !windows,
      env: { ...process.env, DATABASE_URL: databaseUrl, NESSIE_DB_URL: databaseUrl },
      stdio: 'ignore',
      windowsHide: true,
    },
  )
}
const stop = async (child) => {
  if (!child?.pid || child.exitCode !== null) return
  if (process.platform === 'win32') {
    await new Promise((done) => spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' }).once('exit', done))
    return
  }
  await new Promise((done) => {
    const timeout = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }, 10_000)
    child.once('exit', () => { clearTimeout(timeout); done() })
    try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill('SIGTERM') }
  })
}
const main = async () => {
  const api = start('@nessie/api'); const admin = start('@nessie/admin')
  let browser
  try {
    await Promise.all([
      waitFor(`${apiUrl}/api/health`, async (response) => response.status === 200),
      waitFor(adminUrl, async (response) => response.status === 200 && (await response.text()).includes('@vite/client')),
    ])
    const login = await (await fetch(`${apiUrl}/api/auth/dev-login`)).json()
    const token = login.data.token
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
      return call(`/api/knowledge-base/spaces/${spaceId}/files${suffix}`, { method: 'POST', body: form })
    }
    const project = (await call('/api/projects'))[0]
    const space = await call('/api/knowledge-base/spaces', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: `HTML QA ${Date.now()}`, projectId: project.id }),
    })
    const folder = await call(`/api/knowledge-base/spaces/${space.id}/pages`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'assets', kind: 'folder' }),
    })
    await upload(space.id, 'report.css', 'text/css', 'h1 { color: rgb(20, 100, 30); }', folder.id)
    const original = '<!DOCTYPE html><html><head><title>Report</title><link rel="stylesheet" href="assets/report.css"><script>parent.document.body.dataset.injected="yes"</script></head><body><h1>Report title</h1><p>Original text</p></body></html>'
    const html = await upload(space.id, 'report.html', 'text/html', original)
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: 1280, height: 665 } })
    await page.addInitScript((value) => localStorage.setItem('nessie.admin.token', value), token)
    await page.goto(`${adminUrl}/knowledge-base/spaces/${space.id}?pageId=${html.id}`, { waitUntil: 'domcontentloaded' })
    const detail = page.frameLocator('[data-testid="html-file-detail"]')
    await detail.locator('h1').waitFor()
    assert.equal(await detail.locator('h1').evaluate((node) => getComputedStyle(node).color), 'rgb(20, 100, 30)', 'nested CSS resolves')
    assert.equal(await page.locator('body').getAttribute('data-injected'), null, 'uploaded script cannot reach Nessie')
    await page.getByRole('button', { name: 'Preview HTML' }).click()
    await page.frameLocator('[data-testid="html-file-preview"]').locator('h1').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: /Close/ }).click()
    await page.getByRole('button', { name: 'Edit HTML' }).click()
    await detail.locator('p').fill('Edited visually')
    const siblingResponse = page.waitForResponse(response => response.url().includes('/pages')
      && response.request().method() === 'GET')
    await upload(space.id, 'sibling.txt', 'text/plain', 'Another client uploaded this')
    await siblingResponse
    assert.equal(await detail.locator('p').textContent(), 'Edited visually', 'sibling refresh retains the draft')
    assert.equal(await detail.locator('body').getAttribute('contenteditable'), 'true', 'refresh retains editability')
    await page.getByRole('button', { name: 'Save version' }).click()
    let saved
    for (let attempt = 0; attempt < 40; attempt += 1) {
      saved = await call(`/api/knowledge-base/pages/${html.id}`)
      if (saved.latestVersion.id !== html.latestVersion.id) break
      await new Promise((done) => setTimeout(done, 250))
    }
    assert.notEqual(saved.latestVersion.id, html.latestVersion.id, 'visual edit appends a version')
    const bytes = await (await fetch(`${apiUrl}/api/knowledge-base/pages/${html.id}/versions/${saved.latestVersion.id}/download`, { headers: { authorization: `Bearer ${token}` } })).text()
    assert.match(bytes, /assets\/report\.css/, 'stylesheet link survives save')
    assert.match(bytes, /Edited visually/, 'edited body survives save')
    if (capture) {
      await mkdir(resolve(root, 'e2e', 'screenshots', 'knowledge-html'), { recursive: true })
      await page.screenshot({ path: screenshot })
    }
    console.log('knowledge-html e2e: passed')
  } finally {
    await browser?.close()
    await stop(admin)
    await stop(api)
  }
}
await main()
