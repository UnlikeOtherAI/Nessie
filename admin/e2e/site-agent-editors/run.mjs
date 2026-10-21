import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const sourceSha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
const evidence = process.env.SITE_AGENT_EDITOR_EVIDENCE_DIR
if (!evidence || !process.env.CHROMIUM_PATH) throw new Error('Set SITE_AGENT_EDITOR_EVIDENCE_DIR and CHROMIUM_PATH.')
const where = relative(resolve(root, '..'), resolve(evidence))
if (!where || (!where.startsWith('..') && !isAbsolute(where))) throw new Error('Evidence must be outside the worktree.')
await mkdir(evidence, { recursive: true })
const server = await createServer({ configFile: resolve(root, 'vite.config.ts'), root,
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false }, logLevel: 'error' })
let browser
const receipts = []
try {
  await server.listen()
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true })
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.goto(`${origin}/e2e/site-agent-editors/index.html`)
    await page.getByRole('textbox', { name: 'Markdown description', exact: true }).waitFor()
    await page.getByRole('textbox', { name: 'Document body', exact: true }).waitFor()
    await page.waitForFunction(async () => {
      const snapshot = await window.siteAgentEditorFixture.tools.inspect()
      return snapshot.value.controls.filter(({ operations, type }) =>
        operations?.includes('fill') && ['text', 'markdown'].includes(type)).length === 4
    })
    const initial = await page.evaluate(() => window.siteAgentEditorFixture.tools.inspect())
    for (const marker of ['PRIVATE_MARKDOWN_ORIGINAL', 'PRIVATE_DOCUMENT_ORIGINAL', 'PRIVATE_MESSAGE_ORIGINAL', 'PRIVATE_MENTION_ORIGINAL']) {
      assert.ok(!JSON.stringify(initial).includes(marker), marker)
    }
    const retired = await page.evaluate(() => window.siteAgentEditorFixture.retirements())
    for (const [label, value, state, expected] of [
      ['Markdown description', '**Prepared** paragraph.', 'Markdown state', '**Prepared**'],
      ['Document body', 'Document <script>literal</script> paragraph.', 'Document state', '&lt;script&gt;literal&lt;/script&gt;'],
      ['Edit message Markdown', 'Edited message draft.', 'Message state', 'Edited message draft.'],
      ['Channel draft', 'Prepared channel draft.', 'Channel state', 'Prepared channel draft.'],
    ]) {
      const result = await page.evaluate(async ({ label, value }) => {
        const tools = window.siteAgentEditorFixture.tools
        const snapshot = await tools.inspect()
        const field = snapshot.value.controls.find(({ name }) => name === label)
        if (!field) throw new Error(`Missing editable owner ${label}`)
        return tools.execute('page_fill', { fields: [{ ref: field.ref, value }] })
      }, { label, value })
      assert.equal(result.status, 'dispatched', JSON.stringify(result))
      await page.waitForFunction(({ state, expected }) =>
        document.querySelector(`[aria-label="${state}"]`).value.includes(expected), { state, expected })
    }
    assert.equal(await page.evaluate(() => window.siteAgentEditorFixture.retirements()), retired,
      'Draft updates must not replace stable editor registrations')
    await page.screenshot({ path: resolve(evidence, `document-before-markdown-${width}.png`), fullPage: true })
    const codeBlockText = [
      'export const approved = true',
      'const checklistLiteral = "- [ ] remains code";',
      'const htmlLiteral = "<script>literal</script>";',
    ].join('\n')
    const markdownBody = [
      '- [ ] Check the approval path',
      '- [x] Keep the receipt',
      '',
      '```javascript',
      ...codeBlockText.split('\n'),
      '```',
      '',
      '    - [ ] remains indented code',
      '',
      '<script>literal</script>',
    ].join('\n')
    const structured = await page.evaluate(async (value) => {
      const tools = window.siteAgentEditorFixture.tools
      const snapshot = await tools.inspect()
      const field = snapshot.value.controls.find(({ name }) => name === 'Document body')
      if (!field) throw new Error('Missing editable document body')
      return tools.execute('page_fill', { fields: [{ ref: field.ref, value }] })
    }, markdownBody)
    assert.equal(structured.status, 'dispatched', JSON.stringify(structured))
    await page.waitForFunction(() => {
      const body = document.querySelector('[aria-label="Document state"]').value
      return body.includes('<ul>') && body.includes('☐ Check the approval path')
        && body.includes('☑ Keep the receipt') && body.includes('<pre><code')
        && body.includes('export const approved = true') && body.includes('- [ ] remains code')
        && body.includes('- [ ] remains indented code') && body.includes('&lt;script&gt;literal&lt;/script&gt;')
        && !body.includes('```javascript') && !body.includes('<script>')
    })
    const structuredBody = await page.getByLabel('Document state', { exact: true }).inputValue()
    assert.ok(!structuredBody.includes('<script>'), 'Markdown input stays in the editor schema, never raw HTML')
    const diagnostic = await page.evaluate((value) => window.siteAgentEditorFixture.editorDiagnostic(value), markdownBody)
    const codeTextIn = (document) => document?.content?.find(({ type }) => type === 'codeBlock')?.content
      ?.map(({ text }) => text ?? '').join('') ?? null
    assert.equal(codeTextIn(diagnostic?.parsed), codeBlockText, 'token parsing preserves code text before setContent')
    assert.equal(codeTextIn(diagnostic?.current), codeBlockText, 'editor state preserves code text after setContent')
    const editorCodeText = await page.locator('.kb-editor pre > code').first().textContent()
    assert.equal(editorCodeText, codeBlockText, 'live Tiptap code node keeps exact Markdown token text')
    const savedCodeText = await page.evaluate((html) => new DOMParser()
      .parseFromString(html, 'text/html').querySelector('pre > code')?.textContent ?? null, structuredBody)
    assert.equal(savedCodeText, codeBlockText, 'fenced code bytes and line breaks survive the shared editor fill')
    await page.screenshot({ path: resolve(evidence, `document-markdown-structured-${width}.png`), fullPage: true })
    const filled = await page.evaluate(() => window.siteAgentEditorFixture.tools.inspect())
    assert.ok(!JSON.stringify(filled).includes('Prepared channel draft.'), 'Current draft values remain private after edits')
    await page.screenshot({ path: resolve(evidence, `editor-owners-${width}.png`), fullPage: true })
    const field = filled.value.controls.find(({ name }) => name === 'Channel draft')
    await page.evaluate(() => window.siteAgentEditorFixture.unmount())
    const stale = await page.evaluate((ref) => window.siteAgentEditorFixture.tools.execute('page_fill', {
      fields: [{ ref, value: 'Must never reach a retired owner' }],
    }), field.ref)
    assert.equal(stale.status, 'failed')
    await page.evaluate(() => window.siteAgentEditorFixture.dispose())
    receipts.push({ width, realSharedOwners: 4, ownerStateUpdated: true, draftValuesPrivate: true,
      registrationStableAcrossUpdates: true, unmountedEditRefused: true, errors })
    assert.deepEqual(errors, [])
    await page.close()
  }
  await writeFile(resolve(evidence, 'verification.json'), JSON.stringify({ sourceSha, browser: browser.version(), receipts,
    note: 'Actual shared React/Tiptap/Mention components with synthetic state; no live model, sign-in, API writes, or billing.' }, null, 2))
  console.log('Actual Site Agent editor owners passed at 1280/390 with private drafts and stable/disposed registrations.')
} finally { await browser?.close(); await server.close() }
