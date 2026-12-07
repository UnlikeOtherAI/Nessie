import assert from 'node:assert/strict'
import { starterWireframe } from '@nessie/schemas'
import { interactiveSwitch } from './workbench.mjs'

// Disable document SSE to require the authenticated activity WebSocket for both remote MCP writes.
export async function verifyRemoteWindow({ browser, adminUrl, call, token, space, html, saved, bytes, mcp }) {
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
          if (new URL(this.url).pathname === '/api/activity') window.closeActivity = () => this.close()
        }
      }
    })
    const page = await context.newPage()
    page.setDefaultTimeout(15_000)
    // A development remount can retire a connecting socket. Observe the connection
    // that the server acknowledged before starting the independent write.
    const subscribed = page.waitForEvent('websocket', { timeout: 45_000, predicate: async socket => {
      if (new URL(socket.url()).pathname !== '/api/activity') return false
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
    const save = async (baseVersionId, update) => {
      const receipt = await mcp('nessie_doc_source_update', { pageId: html.id, baseVersionId,
        ...update })
      assert.equal(receipt.persisted, true)
      return receipt.version
    }
    const received = activity.waitForEvent('framereceived', { predicate: frame => {
      const event = JSON.parse(String(frame.payload))
      return event.event === 'directory.updated' && event.data.id === html.id
    } })
    const start = performance.now()
    const [version] = await Promise.all([
      save(saved.latestVersion.id, { find: 'Edited visually', replace: 'First remote edit' }), received,
    ])
    await prototype.getByText('First remote edit', { exact: true }).waitFor()
    console.log(`standalone HTML WebSocket refresh: ${Math.round(performance.now() - start)} ms from write request`)

    await toggle.click()
    await page.getByRole('button', { name: 'Edit text' }).click()
    await visual.locator('p').fill('Local draft')
    const changed = page.waitForResponse(async response => {
      if (!response.ok() || new URL(response.url()).pathname !== `/api/knowledge-base/directory/pages/${html.id}`) {
        return false
      }
      const latest = (await response.json()).data.page.latestVersion?.id
      return Boolean(latest && latest !== version.id)
    })
    const contentBase64 = Buffer.from(bytes.replace('Edited visually', 'Second remote edit')).toString('base64')
    const [metadata, second] = await Promise.all([changed, save(version.id, { contentBase64 })])
    assert.equal((await metadata.json()).data.page.latestVersion.id, second.id)
    assert.equal(await visual.locator('p').innerText(), 'Local draft')
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await visual.getByText('Second remote edit', { exact: true }).waitFor()
    await toggle.click()
    await prototype.getByText('Second remote edit', { exact: true }).waitFor()

    const gate = Promise.withResolvers()
    await page.routeWebSocket('**/api/activity*', async route => {
      await gate.promise
      route.connectToServer()
    })
    const disconnected = activity.waitForEvent('close')
    await page.evaluate(() => window.closeActivity())
    await disconnected
    try {
      await save(second.id, { find: 'Second remote edit', replace: 'Saved while disconnected' })
    } finally {
      gate.resolve()
    }
    await prototype.getByText('Saved while disconnected', { exact: true }).waitFor()

    const content = starterWireframe({ title: 'Live package', home: 'Home', about: 'About', footer: 'Shared footer' })
    const wireframe = await call(`/api/knowledge-base/spaces/${space.id}/pages`, { method: 'POST',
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
