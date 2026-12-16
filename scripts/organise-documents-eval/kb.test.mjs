import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

test('the Docs eval requires a fresh version even when the replacement still matches', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-docs-eval-'))
  t.after(() => rmSync(dir, { force: true, recursive: true }))
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    agent: { id: 'author' }, pages: [], spaces: [{ id: 'docs', kind: 'home' }],
    run: { no: 1, fresh: [], sources: [] },
  }))
  const call = (tool, args) => execFileSync(process.execPath,
    [fileURLToPath(new URL('./kb.mjs', import.meta.url)), dir, tool, JSON.stringify(args)], { encoding: 'utf8' })
  const created = call('kb_document_compose', { spaceId: 'docs', title: 'Plan', markdown: 'One. Two.' })
  const pageId = /pageId=(\w+)/.exec(created)?.[1]
  const baseVersionId = /versionId=(\w+)/.exec(created)?.[1]
  assert.ok(pageId && baseVersionId)
  const later = { pageId, edits: [{ find: 'Two.', replace: 'Four.' }] }
  assert.match(call('kb_document_edit', later), /^ERROR: .*baseVersionId/)
  const saved = call('kb_document_edit', { pageId, baseVersionId, edits: [{ find: 'One.', replace: 'Three.' }] })
  assert.match(call('kb_document_edit', { ...later, baseVersionId }), /^ERROR: .*baseVersionId/)
  const read = call('kb_page_read', { pageId })
  assert.match(read, /Three\. Two\./)
  const latest = JSON.parse(read.split('\n')[0]).versionId
  assert.equal(/versionId=(\w+)/.exec(saved)?.[1], latest)
  assert.doesNotMatch(call('kb_document_edit', { ...later, baseVersionId: latest }), /^ERROR/)
})
