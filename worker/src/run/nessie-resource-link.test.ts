import assert from 'node:assert/strict'
import test from 'node:test'
import { formatNessieResourceLink } from './nessie-resource-link.js'

test('resolved resource names cannot close the label or introduce another destination', () => {
  assert.equal(formatNessieResourceLink({ kind: 'document', id: 'page', spaceId: 'space',
    name: 'Plan \\ [draft](https://example.invalid)\r\nnext' }),
  '[Plan \\\\ \\[draft\\](https://example.invalid)  next](/knowledge-base/spaces/space?pageId=page)')
})

test('document and space destinations encode identifiers through the canonical builder', () => {
  assert.equal(formatNessieResourceLink({ kind: 'document', id: 'page/#?x=1', spaceId: 'space/&', name: 'A' }),
    '[A](/knowledge-base/spaces/space%2F%26?pageId=page%2F%23%3Fx%3D1)')
  assert.equal(formatNessieResourceLink({ kind: 'space', id: 'space/#?', name: 'My Docs' }),
    '[My Docs](/knowledge-base/spaces/space%2F%23%3F)')
})

test('missing names and document parent context remain invalid', () => {
  assert.throws(() => formatNessieResourceLink({ kind: 'space', id: 'space', name: ' ' }), /name is required/)
  assert.throws(() => formatNessieResourceLink({ kind: 'document', id: 'page', name: 'Plan' }), /spaceId is required/)
})
