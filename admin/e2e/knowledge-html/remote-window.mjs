import assert from 'node:assert/strict'
import { starterWireframe } from '@nessie/schemas'
import { API_URL } from '../navigation/lib/config.mjs'
import { interactiveSwitch } from './workbench.mjs'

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
    // A development remount can retire a connecting socket. Observe the connection
    // that the server acknowledged before starting the independent write.
    const subscribed = page.waitForEvent('websocket', { timeout: 45_000, predicate: async socket => {
      if (new URL(socket.url()).pathname !== '/api/v1/messaging/activity') return false
      const receipt = await socket.waitForEvent('framereceived', { timeout: 15_000,
        predicate: frame => JSON.parse(String(frame.payload)).type === 'subscribed',
      }).catch(() => null)
      return receipt !== null
    } })
    const [activity] = await Promise.all([subscribed,
      page.goto(`${adminUrl}/documents/${space.id}/${html.id}`, { waitUntil: 'commit' })])
    const toggle = interactiveSwitch(page)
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
    const latest = async () => {
      const { latestVersion } = await call(`/api/v1/knowledge/pages/${html.id}`)
      const response = await fetch(`${API_URL}/api/v1/knowledge/pages/${html.id}/versions/${latestVersion.id}/download`,
        { headers: { authorization: `Bearer ${token}` } })
      return { ...latestVersion, text: await response.text() }
    }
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
    const received = activity.waitForEvent('framereceived', { predicate: frame => {
      const event = JSON.parse(String(frame.payload))
      return event.event === 'directory.updated' && event.data.id === html.id
    } })
    const start = performance.now()
    await Promise.all([
      save(saved.latestVersion, { find: 'Edited visually', replace: 'First remote edit' }), received,
    ])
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
    await visual.getByText('Local draft, still typing', { exact: true }).waitFor({ timeout: 5_000 }).catch(async error => {
      console.error('remote window: typing went to', await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 200)))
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
    const disconnected = activity.waitForEvent('close')
    await page.evaluate(() => window.closeActivity())
    await disconnected
    try {
      await saveOnLatest(() => ({ find: 'Second remote edit', replace: 'Saved while disconnected' }))
    } finally {
      gate.resolve()
    }
    await prototype.getByText('Saved while disconnected', { exact: true }).waitFor()

    const content = starterWireframe({ title: 'Live package', home: 'Home', about: 'About', footer: 'Shared footer' })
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
