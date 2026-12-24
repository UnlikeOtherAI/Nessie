import assert from 'node:assert/strict'
import { linkedWireframe } from '../../../packages/knowledge/test/linked-wireframe-fixture.mjs'
import { API_URL } from '../navigation/lib/config.mjs'
import { tryButton, readHtmlDraft } from './workbench.mjs'

// Disable document SSE to require the authenticated activity WebSocket for both remote MCP writes.
export async function verifyRemoteWindow({ browser, adminUrl, call, token, space, html, saved, mcp }) {
  const context = await browser.newContext()
  try {
    await context.addInitScript(value => {
      if (window === window.top) localStorage.setItem('nessie.admin.token', value)
    }, token)
    await context.route('**/pages/*/live?*', route => route.abort())
    // Retain the real activity socket so the test can disconnect just that lane.
    await context.addInitScript(() => {
      const NativeSocket = window.WebSocket
      window.WebSocket = class extends NativeSocket {
        constructor(...args) {
          super(...args)
          if (new URL(this.url).pathname === '/api/v1/messaging/activity') window.closeActivity = () => this.close()
        }
      }
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    // The shell replaces its socket while it starts, so what is asked about is whichever one is open.
    let activity = null
    let changes = 0
    page.on('websocket', socket => {
      if (new URL(socket.url()).pathname !== '/api/v1/messaging/activity') return
      socket.on('framereceived', frame => {
        const event = JSON.parse(String(frame.payload))
        if (event.type === 'subscribed') activity = socket
        if (event.event === 'directory.updated' && event.data.id === html.id) changes += 1
      })
      socket.on('close', () => { if (activity === socket) activity = null })
    })
    const until = async (test, what, timeoutMs = 15_000) => {
      for (const deadline = Date.now() + timeoutMs; !test();) {
        if (Date.now() > deadline) throw new Error(`never happened: ${what}`)
        await new Promise(done => setTimeout(done, 25))
      }
    }
    await page.goto(`${adminUrl}/documents/${space.id}/${html.id}`, { waitUntil: 'commit' })
    await until(() => activity, 'the activity socket subscribed', 45_000)
    const toggle = tryButton(page)
    const visual = page.frameLocator('[data-testid="html-file-detail"]')
    const prototype = page.frameLocator('[data-testid="interactive-html-preview"]').frameLocator('iframe')
    await toggle.click()
    await prototype.getByText('Edited visually', { exact: true }).waitFor()
    const save = async ({ id: baseVersionId, draftRevision: baseDraftRevision }, update) => {
      const receipt = await mcp('nessie_doc_source_update', { pageId: html.id, baseVersionId, baseDraftRevision,
        ...update })
      assert.equal(receipt.persisted, true)
      return receipt.version
    }
    const latest = () => readHtmlDraft(API_URL, html.id, token, async () =>
      (await call(`/api/v1/knowledge/pages/${html.id}`)).latestVersion)
    const savedWhen = async (test, what) => {
      let last
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const current = last = await latest()
        if (test(current.text)) return current
        await new Promise(done => setTimeout(done, 250))
      }
      throw new Error(`never saved: ${what}; the newest version reads ${JSON.stringify(last?.text)}`)
    }
    // A writer elsewhere re-reads and tries again when the person's own save got in first, as an agent would.
    const saveOnLatest = async (change) => {
      let failure
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const current = await latest()
        try { return await save(current, change(current.text)) } catch (error) { failure = error }
      }
      throw failure
    }
    const start = performance.now()
    const before = changes
    await save(saved.latestVersion, { find: 'Edited visually', replace: 'First remote edit' })
    await until(() => changes > before, 'the page named on the activity socket')
    await prototype.getByText('First remote edit', { exact: true }).waitFor()
    console.log(`standalone HTML WebSocket refresh: ${Math.round(performance.now() - start)} ms from write request`)

    // Text typed on the page saves by itself, and a version saved elsewhere meanwhile keeps its own change.
    await toggle.click()
    await page.getByRole('button', { name: 'Edit text' }).click()
    await visual.locator('p').fill('Local draft')
    await savedWhen(text => text.includes('>Local draft</p>') && text.includes('Report title'), 'the page edit')
    // As a person would: click into the paragraph, go to its end, and type.
    await visual.locator('p').click()
    await page.keyboard.press('End')
    await page.keyboard.type(', still typing')
    const typed = visual.getByText('Local draft, still typing', { exact: true })
    await typed.waitFor({ timeout: 5_000 }).catch(async error => {
      const focused = await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200))
      console.error('remote window: typing went to', focused)
      throw error
    })
    const second = await saveOnLatest(text => ({ contentBase64: Buffer.from(
      text.replace(/Report title[^<]*/, 'Second remote edit')).toString('base64') }))
    assert.ok(second.id)
    // The page holds still under the person typing on it; what they type next lands on top of the remote heading.
    await page.keyboard.type(' again')
    await savedWhen(text => text.includes('Second remote edit') && text.includes('Local draft, still typing again'),
      'both the remote heading and the typing on the page')
    assert.equal(await visual.locator('p').innerText(), 'Local draft, still typing again')
    await page.getByRole('button', { name: 'Edit text' }).click()
    await visual.getByText('Second remote edit', { exact: true }).waitFor()
    await toggle.click()
    await prototype.getByText('Second remote edit', { exact: true }).waitFor()

    const gate = Promise.withResolvers()
    await page.routeWebSocket('**/api/v1/messaging/activity*', async route => {
      await gate.promise
      route.connectToServer()
    })
    await page.evaluate(() => window.closeActivity())
    await until(() => !activity, 'the activity socket closed')
    try {
      await saveOnLatest(() => ({ find: 'Second remote edit', replace: 'Saved while disconnected' }))
    } finally {
      gate.resolve()
    }
    await prototype.getByText('Saved while disconnected', { exact: true }).waitFor()

    const content = linkedWireframe({ title: 'Live package', home: 'Home', about: 'About', footer: 'Shared footer' })
    const wireframe = await call(`/api/v1/knowledge/spaces/${space.id}/pages`, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'Live package', kind: 'package', body: JSON.stringify(content) }) })
    await page.goto(`${adminUrl}/documents/${space.id}/${wireframe.id}`, { waitUntil: 'domcontentloaded' })
    const rendered = page.frameLocator('[data-testid="wireframe-preview"]')
    await rendered.getByText('Shared footer', { exact: true }).first().waitFor()
    const path = 'content/components/footer.yaml'
    const read = await mcp('nessie_doc_package_read', { pageId: wireframe.id, path })
    assert.ok(read.content.includes('Shared footer'))
    const yamlStart = performance.now()
    const edited = await mcp('nessie_doc_package_edit', { pageId: wireframe.id, revision: read.revision,
      operations: [{ type: 'edit_file', path, find: 'Shared footer', replace: 'New footer from MCP' }] })
    assert.equal(edited.persisted, true)
    await rendered.getByText('New footer from MCP', { exact: true }).first().waitFor()
    console.log(`standalone YAML WebSocket refresh: ${Math.round(performance.now() - yamlStart)} ms from MCP request`)
  } finally {
    await context.close()
  }
}
