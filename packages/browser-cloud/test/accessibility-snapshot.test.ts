import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { accessibilitySnapshotMetadata } from '../src/accessibility-snapshot.js'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/editable-ax.json', import.meta.url), 'utf8')) as {
  nodes: Array<{ nodeId: string; backendDOMNodeId?: number; name?: { value?: string }; role?: { value?: string } }>
}

test('real Chromium AX projection omits editable descendants while keeping labels and public text', () => {
  const metadata = accessibilitySnapshotMetadata(fixture.nodes)
  const names = fixture.nodes.filter((node) => !metadata.get(node.nodeId)?.snapshotExcluded)
    .map((node) => metadata.get(node.nodeId)?.snapshotName ?? node.name?.value ?? '')
  for (const name of ['Input label', 'Textarea label', 'Editor label', 'Password label', 'Public explanation', 'Public partial', 'Continue']) {
    assert.ok(names.includes(name), name)
  }
  for (const marker of ['input-secret-marker', 'textarea-secret-marker', 'editor-secret-marker', 'unlabelled-editor-secret-marker', 'related-editor-secret-marker']) {
    assert.ok(!names.join('\n').includes(marker), marker)
    assert.ok(fixture.nodes.some((node) => node.name?.value?.includes(marker)), 'fixture must reproduce raw leak')
  }
})

test('missing DOM ids and AX bounds cannot sever editable ancestry; unsafe derived names are blank', () => {
  const entries: Array<Record<string, unknown>> = [
    { nodeId: 'editor', role: { value: 'generic' }, properties: [{ name: 'editable', value: { value: 'richtext' } }],
      name: { value: 'Public label', sources: [{ type: 'attribute', value: { value: 'Public label' } }] }, backendDOMNodeId: 5 },
    { nodeId: 'middle', parentId: 'editor', role: { value: 'generic' } },
    { nodeId: 'text', parentId: 'middle', backendDOMNodeId: 7, role: { value: 'StaticText' }, name: { value: 'private' } },
    { nodeId: 'related', role: { value: 'button' }, name: { value: 'private', sources: [
      { type: 'relatedElement', value: { value: 'private' }, attributeValue: { relatedNodes: [{ backendDOMNodeId: 7 }] } },
    ] } },
    { nodeId: 'contents', role: { value: 'button' }, name: { value: 'private', sources: [
      { type: 'contents', value: { value: 'private' } },
    ] } },
  ]
  entries[0]!.parentId = 'contents'
  const metadata = accessibilitySnapshotMetadata(entries)
  assert.equal(metadata.get('text')?.snapshotExcluded, true)
  assert.equal(metadata.get('related')?.snapshotName, '')
  assert.equal(metadata.get('contents')?.snapshotName, '')
  assert.equal(metadata.get('editor')?.snapshotName, undefined)
})

test('derived labels retain public wrapper text while omitting nested editor contents', () => {
  const metadata = accessibilitySnapshotMetadata([
    { nodeId: 'wrapper', backendDOMNodeId: 40, role: { value: 'generic' } },
    { nodeId: 'label', parentId: 'wrapper', role: { value: 'StaticText' }, name: { value: 'Public partial' } },
    { nodeId: 'editor', parentId: 'wrapper', backendDOMNodeId: 41, role: { value: 'generic' },
      properties: [{ name: 'editable', value: { value: 'richtext' } }] },
    { nodeId: 'private', parentId: 'editor', role: { value: 'StaticText' }, name: { value: 'private' } },
    { nodeId: 'button', role: { value: 'button' }, name: { value: 'Public partial private', sources: [
      { type: 'relatedElement', value: { value: 'Public partial private' }, attributeValue: { relatedNodes: [{ backendDOMNodeId: 40 }] } },
    ] } },
  ])
  assert.equal(metadata.get('button')?.snapshotName, 'Public partial')
  assert.equal(metadata.get('private')?.snapshotExcluded, true)
})
