import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

// A disposable, non-persistent Chromium page; never a user's browser profile.
const browser = await chromium.launch({
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  headless: true,
})
try {
  const page = await browser.newPage()
  await page.setContent(`<!doctype html><title>Editable AX fixture</title>
    <p>Public explanation</p><label>Input label<input value="input-secret-marker"></label>
    <label>Textarea label<textarea>textarea-secret-marker</textarea></label>
    <div contenteditable="true" aria-label="Editor label"><b>editor-secret-marker</b></div>
    <div contenteditable="true"><span>unlabelled-editor-secret-marker</span></div>
    <input type="password" value="password-secret-marker" aria-label="Password label">
    <button>Continue</button>`)
  const cdp = await page.context().newCDPSession(page)
  const tree = await cdp.send('Accessibility.getFullAXTree')
  const rawNames = tree.nodes.map(node => node.name?.value ?? '').join('\n')
  for (const marker of ['textarea-secret-marker', 'editor-secret-marker', 'unlabelled-editor-secret-marker']) {
    assert.ok(rawNames.includes(marker), `Real Chromium AX must reproduce ${marker} in node names`)
  }
  await mkdir('tmp', { recursive: true })
  await writeFile('tmp/browser-editable-ax.json', JSON.stringify(tree, null, 2))
  console.log('Real Chromium AX editable-descendant leakage reproduced', {
    nodes: tree.nodes.length,
    editableNodes: tree.nodes.filter(node => node.properties?.some(property => property.name === 'editable')).length,
  })
} finally { await browser.close() }
