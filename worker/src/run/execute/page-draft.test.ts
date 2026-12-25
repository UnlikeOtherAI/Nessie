import assert from 'node:assert/strict'
import test from 'node:test'
import { createPageDraftRecorder } from './page-draft.js'

const recorder = () => createPageDraftRecorder({ prisma: {} as never, runId: 'run',
  realtimeTransport: { publishDocumentEphemeral: async () => { throw new Error('nothing may be published') } } as never })
const args = '{"pageId":"p1","versionId":"v","draftRevision":0,"content":"<h1>Shop</h1>"}'

test('a turn that may not save into the page shows nothing in it and carries on', async () => {
  const drafts = recorder()
  drafts.beginInvocation('one')
  drafts.handleToolCallDelta({ id: 'call', index: 0, invocationId: 'one', text: args, toolName: 'html_file_edit' })
  let asked = 0
  drafts.bind(() => { asked += 1; throw new Error('You do not have write access to this file') })
  drafts.handleToolCallDelta({ id: 'call', index: 0, invocationId: 'one', text: ' ', toolName: 'html_file_edit' })
  drafts.handleToolCallDelta({ id: 'other', index: 1, invocationId: 'one', text: args, toolName: 'web_search' })
  await drafts.settle('call')
  await drafts.close()
  assert.ok(asked <= 1)
  assert.equal(drafts.hasSaved(), false)
})

test('what a refused call wrote is kept for the page and the revision it was written for', () => {
  const drafts = recorder()
  const operations = [{ type: 'write_file' as const, path: 'content/pages/home.yaml', content: 'id: home\n' }]
  assert.equal(drafts.kept('p1', 3), null)
  drafts.keep('call', 'p1', { revision: 3, operations })
  assert.deepEqual(drafts.kept('p1', 3), operations)
  assert.equal(drafts.kept('p1', 4), null)
  assert.equal(drafts.kept('p2', 3), null)
})
