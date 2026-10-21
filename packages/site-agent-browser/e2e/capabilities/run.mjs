import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const evidence = process.env.SITE_AGENT_CAPABILITIES_EVIDENCE_DIR
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set SITE_AGENT_CAPABILITIES_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(resolve(root, '../..'), resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const server = await createServer({ configFile: false, root, appType: 'custom', logLevel: 'error',
  server: { host: '127.0.0.1', port: 0, hmr: false } })
server.middlewares.use((request, response, next) => {
  if (!request.url.startsWith('/src/') && !request.url.startsWith('/e2e/') && !request.url.startsWith('/@')) {
    response.setHeader('content-type', 'text/html')
    response.end('<!doctype html><html lang="en"><title>SDK capability evaluation</title><style>'
      + 'body{font:16px system-ui;margin:24px}label{display:block;margin:8px 0}button{margin:6px;padding:8px}'
      + 'input,select,[contenteditable]{padding:6px;border:1px solid #aaa}tr{cursor:pointer}main{max-width:700px}'
      + '</style><main></main><div id="semantic-owner">Canvas selection owner</div>'
      + '<script type="module" src="/e2e/capabilities/fixture.ts"></script></html>'); return
  }
  next()
})
let browser
const receipts = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1100 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(origin)
    await page.waitForFunction(() => window.capabilitiesFixture)
    const inspect = () => page.evaluate(() => window.capabilitiesFixture.tools.inspect())
    const execute = (name, args) => page.evaluate(({ name, args }) => window.capabilitiesFixture.tools.execute(name, args), { name, args })
    const click = async (name) => {
      const snapshot = await inspect()
      const control = snapshot.value.controls.find((item) => item.name === name)
      assert.ok(control, `Visible control missing: ${name}`)
      const result = await execute('page_click', { ref: control.ref })
      assert.equal(result.status, 'dispatched', JSON.stringify(result))
    }
    const fill = async (name, value, expected = 'dispatched') => {
      const snapshot = await inspect()
      const control = snapshot.value.controls.find((item) => item.name === name)
      assert.ok(control, `Visible field missing: ${name}`)
      const result = await execute('page_fill', { fields: [{ ref: control.ref, value }] })
      assert.equal(result.status, expected, JSON.stringify(result))
    }
    const list = await inspect()
    assert.equal(list.value.capabilityStatus, 'ready')
    assert.ok(list.value.capabilities.some(({ name }) => name === 'record_patch'))
    assert.ok(list.value.capabilities.some(({ name }) => name === 'canvas_selection'))
    await click('Advanced options')
    assert.equal(await page.locator('details').getAttribute('open'), '')
    await click('Sample item')
    await click('Edit item')
    const edit = await inspect()
    for (const sentinel of ['PRIVATE_RICH_DRAFT_SENTINEL', 'UNREGISTERED_DRAFT_SENTINEL', 'SECRET_SENTINEL', 'private current value']) {
      assert.ok(!JSON.stringify(edit).includes(sentinel), sentinel)
    }
    await fill('Name', 'Edited item')
    assert.equal(await page.locator('#blur-state').innerText(), 'Draft committed on blur')
    for (const [label, value] of [['Due date', '2026-10-21'], ['Time', '12:45'], ['Month', '2026-10'], ['Week', '2026-W43'],
      ['Moment', '2026-10-21T12:45'], ['Count', '7'], ['Colour', '#123456'], ['Scale', '23']]) await fill(label, value)
    await fill('Locked', 'Cannot replace', 'failed')
    await fill('Description', '**Edited draft**')
    assert.equal(await page.locator('[aria-label="Description"]').innerText(), '**Edited draft**')
    const selected = await inspect()
    assert.equal((await execute('page_select', { ref: selected.value.controls.find(({ name }) => name === 'Queue').ref, value: 'later' })).status, 'dispatched')
    assert.equal(await page.locator('select').inputValue(), 'later')
    await click('Enabled'); assert.equal(await page.locator('[role="switch"]').getAttribute('aria-checked'), 'true')
    await click('Details tab'); assert.equal(await page.locator('main').getAttribute('data-tab'), 'details')
    await click('Actions'); await click('Archive draft')
    await page.screenshot({ path: resolve(evidence, `edit-controls-${width}.png`) })
    await click('Save item'); assert.equal(await page.locator('main p').innerText(), 'Edited item')
    await click('Back to list')
    const first = await inspect()
    const native = first.value.capabilities.find(({ name }) => name === 'record_patch')
    const oldEpoch = await page.evaluate(() => window.capabilitiesFixture.getEpoch())
    await page.evaluate(() => window.capabilitiesFixture.registerRecord(2))
    assert.notEqual(await page.evaluate(() => window.capabilitiesFixture.getEpoch()), oldEpoch)
    assert.equal((await execute('page_tool_execute', {
      ref: native.ref, capabilityFingerprint: first.value.capabilityFingerprint, arguments: { name: 'Stale write' },
    })).status, 'failed')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 0)
    const changed = await inspect()
    assert.notEqual(changed.value.capabilityFingerprint, first.value.capabilityFingerprint)
    const current = changed.value.capabilities.find(({ name }) => name === 'record_patch')
    assert.equal((await execute('page_tool_execute', {
      ref: current.ref, capabilityFingerprint: changed.value.capabilityFingerprint, arguments: { name: 7 },
    })).status, 'failed')
    const fresh = await inspect()
    assert.equal((await execute('page_tool_execute', { ref: fresh.value.capabilities.find(({ name }) => name === 'record_patch').ref,
      capabilityFingerprint: fresh.value.capabilityFingerprint, arguments: { name: 'Native edited item' } })).status, 'dispatched')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getNativeCalls()), 1)
    assert.ok((await page.evaluate(() => window.capabilitiesFixture.nativeNames())).some((name) => name.includes('canvas_selection')))
    assert.equal((await page.evaluate(() => window.capabilitiesFixture.executePublished())).status, 'dispatched')
    assert.equal(await page.evaluate(() => window.capabilitiesFixture.getLocalCalls()), 1)
    const oldLocal = await inspect()
    await page.evaluate(() => window.capabilitiesFixture.removeLocal())
    assert.equal((await execute('page_tool_execute', { ref: oldLocal.value.capabilities.find(({ name }) => name === 'canvas_selection').ref,
      capabilityFingerprint: oldLocal.value.capabilityFingerprint, arguments: {} })).status, 'failed')
    await page.screenshot({ path: resolve(evidence, `list-after-roundtrip-${width}.png`) })
    receipts.push({ width, nativeAvailable: await page.evaluate(() => window.capabilitiesFixture.nativeAvailable),
      listDetailEditList: true, inputTypes: 8, richDraftPrivate: true, nativeSchemaChange: true, staleExecutionRefused: true,
      semanticNativePublication: true, errors })
    await page.evaluate(() => window.capabilitiesFixture.dispose())
    assert.deepEqual(errors, [])
    await page.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ browser: browser.version(),
    note: 'Synthetic current-draft WebMCP producer when native API is absent; no model, login, billing, or customer data.', receipts }, null, 2))
  console.log('SDK capabilities: list/detail/edit/list, field owners, WebMCP refresh and native publication passed at 1280/390.')
} finally { await browser?.close(); await server.close() }
