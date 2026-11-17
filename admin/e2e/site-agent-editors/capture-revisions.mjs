import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { chromium } from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'

const admin = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const root = resolve(admin, '..')
const path = 'admin/src/components/features/knowledge/RichTextEditor.tsx'
const target = resolve(root, path)
const base = process.argv[2]
const evidence = process.env.SITE_AGENT_EDITOR_EVIDENCE_DIR
assert.ok(base && evidence && process.env.CHROMIUM_PATH, 'Set base revision, evidence directory and Chrome path')
assert.equal(execFileSync('git', ['status', '--porcelain', '--', path], { cwd: root, encoding: 'utf8' }), '',
  'Revision capture requires an unchanged editor source file')
const location = relative(root, resolve(evidence))
assert.ok(location && (location.startsWith('..') || isAbsolute(location)), 'Evidence must live outside the worktree')
const before = execFileSync('git', ['show', `${base}:${path}`], { cwd: root })
const original = await readFile(target)
const finalRevision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
await mkdir(evidence, { recursive: true })
const markdown = '- [ ] Navigate between pages\n- [x] Open a dialog\n\n```javascript\nfunction add(a, b) {\n  return a + b;\n}\n```'
let server, browser
try {
  for (const [state, source] of [['before', before], ['after', original]]) {
    await writeFile(target, source)
    server = await createServer({ root: admin, configFile: resolve(admin, 'vite.config.ts'), logLevel: 'error',
      server: { host: '127.0.0.1', port: 0, hmr: false },
      optimizeDeps: { entries: ['e2e/site-agent-editors/index.html'] } })
    await server.listen()
    const origin = `http://127.0.0.1:${server.httpServer.address().port}`
    const health = await fetch(`${origin}/e2e/site-agent-editors/index.html`)
    assert.ok(health.ok && (await health.text()).includes('@vite/client'))
    browser = withShellBoot(await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true }))
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, locale: 'en-GB' })
      await page.goto(`${origin}/e2e/site-agent-editors/index.html`)
      await page.getByRole('textbox', { name: 'Document body', exact: true }).waitFor()
      const result = await page.evaluate(async (value) => {
        const tools = window.siteAgentEditorFixture.tools
        const snapshot = await tools.inspect()
        const field = snapshot.value.controls.find(({ name }) => name === 'Document body')
        return tools.execute('page_fill', { fields: [{ ref: field.ref, value }] })
      }, markdown)
      assert.equal(result.status, 'dispatched', JSON.stringify(result))
      if (state === 'after') await page.locator('.kb-editor pre > code').waitFor()
      else assert.ok((await page.locator('.kb-editor').innerText()).includes('```javascript'))
      await page.locator('.kb-editor').screenshot({ path: resolve(evidence, `markdown-${state}-${width}.png`) })
      await page.close()
    }
    await browser.close(); browser = undefined
    await server.close(); server = undefined
  }
  await writeFile(resolve(evidence, 'markdown-revisions.json'), JSON.stringify({ base, finalRevision,
    component: path, widths: [1280, 390], controlledWebMcpFill: true }, null, 2))
} finally {
  await browser?.close()
  await server?.close()
  await writeFile(target, original)
}
console.log('Matching base/final document editor screenshots captured at 1280/390.')
