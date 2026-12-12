import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'
import { accessibilitySnapshotMetadata } from '../packages/browser-cloud/dist/accessibility-snapshot.js'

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
    <div id="related-label">Public partial<div contenteditable="true">related-editor-secret-marker</div></div>
    <button aria-labelledby="related-label">Related label</button><button>Continue</button>`)
  const cdp = await page.context().newCDPSession(page)
  const tree = await cdp.send('Accessibility.getFullAXTree')
  const rawNames = tree.nodes.map(node => node.name?.value ?? '').join('\n')
  for (const marker of ['textarea-secret-marker', 'editor-secret-marker', 'unlabelled-editor-secret-marker', 'related-editor-secret-marker']) {
    assert.ok(rawNames.includes(marker), `Real Chromium AX must reproduce ${marker} in node names`)
  }
  const derived = tree.nodes.find(node => node.role?.value === 'button' && node.name?.value?.includes('related-editor-secret-marker'))
  assert.ok(derived, 'Real aria-labelledby must reproduce a wrapper-derived editable value')
  const metadata = accessibilitySnapshotMetadata(tree.nodes)
  assert.equal(metadata.get(derived.nodeId)?.snapshotName, 'Public partial')
  const projected = tree.nodes.filter(node => !metadata.get(node.nodeId)?.snapshotExcluded)
    .map(node => metadata.get(node.nodeId)?.snapshotName ?? node.name?.value ?? '').join('\n')
  for (const marker of ['input-secret-marker', 'textarea-secret-marker', 'editor-secret-marker', 'unlabelled-editor-secret-marker', 'related-editor-secret-marker']) {
    assert.ok(!projected.includes(marker), `Common AX projection must omit ${marker}`)
  }
  assert.ok(projected.includes('Editor label'))
  assert.ok(projected.includes('Public explanation'))
  await mkdir('tmp', { recursive: true })
  await writeFile('tmp/browser-editable-ax.json', JSON.stringify(tree, null, 2))
  console.log('Real Chromium AX leakage reproduced and common projection verified', {
    nodes: tree.nodes.length,
    editableNodes: tree.nodes.filter(node => node.properties?.some(property => property.name === 'editable')).length,
  })
} finally { await browser.close() }
