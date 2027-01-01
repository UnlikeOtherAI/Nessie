import assert from 'node:assert/strict'
import test from 'node:test'
import { MANIFEST } from './definitions.js'

test('public research uses native tools without a Treg app or an MCP remote', () => {
  for (const app of MANIFEST.entries) {
    assert.notEqual(app.slug, 'treg')
    if (app.kind === 'connector') {
      assert.equal(app.remotes.some(remote => String(remote.url).startsWith('https://treg.to/')), false)
    }
  }
})
