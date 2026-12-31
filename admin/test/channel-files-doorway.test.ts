import assert from 'node:assert/strict'
import test from 'node:test'
import {
  agentDocumentsPath,
  hasDocumentsHome,
} from '../src/components/features/channels/panels/channel-files-doorway'
import { attachmentPreviewPath } from '../src/lib/uploads'

const AGENT_ID = '62000000-0000-4000-8000-000000000003'
const ordinary = { id: AGENT_ID, systemManaged: false }
const builtIn = { id: AGENT_ID, systemManaged: true }
const readable = { space: { canRead: true as const, id: '62000000-0000-4000-8000-000000000007', name: 'Scout' } }

test('an ordinary agent keeps documents; a built-in one has none to link to', () => {
  assert.equal(hasDocumentsHome(ordinary), true)
  assert.equal(hasDocumentsHome(builtIn), false)
})

test('the documents link opens the resolved space in Docs, for a reader who may open them', () => {
  assert.equal(agentDocumentsPath(ordinary, readable), `/knowledge-base/spaces/${readable.space.id}`)
})

test('no link is drawn before the documents read answers, or when it refuses', () => {
  assert.equal(agentDocumentsPath(ordinary, undefined), null)
  assert.equal(agentDocumentsPath(ordinary, { space: null }), null)
  assert.equal(agentDocumentsPath(ordinary, { space: { canRead: false } }), null)
  // A built-in agent's page has no Documents surface, whatever a read might say.
  assert.equal(agentDocumentsPath(builtIn, readable), null)
})

test('a preview is the thumbnail, the original for an image without one, and nothing otherwise', () => {
  const id = '62000000-0000-4000-8000-000000001000'
  assert.equal(attachmentPreviewPath({ hasThumbnail: true, id, kind: 'image' }), `/api/attachments/${id}/thumbnail`)
  assert.equal(attachmentPreviewPath({ hasThumbnail: true, id, kind: 'file' }), `/api/attachments/${id}/thumbnail`)
  assert.equal(attachmentPreviewPath({ hasThumbnail: false, id, kind: 'image' }), `/api/attachments/${id}`)
  assert.equal(attachmentPreviewPath({ hasThumbnail: false, id, kind: 'file' }), null)
})
