import assert from 'node:assert/strict'
import test from 'node:test'
import { readAssistantReplies } from '../src/services/voice/voice-handoff.js'

test('voice reply polling carries the same current team and UOA identity into both disclosure reads', async () => {
  const identity = { subject: 'caller', organizationId: 'org-uoa', teamId: 'team-uoa', tokenVersion: 3 }
  const lanes: (string | undefined)[] = []
  const replies = await readAssistantReplies({} as never, {
    anchor: { createdAt: new Date(0), id: 'handoff', rootMessageId: null },
    organizationId: 'org-local', teamId: 'selected-team', uoaIdentity: identity,
    viewerUserId: 'caller-local', threadId: 'call-thread',
  }, async (_prisma, threadId, viewer) => {
    assert.equal(threadId, 'call-thread')
    assert.equal(viewer?.viewerUserId, 'caller-local')
    assert.equal(viewer?.teamId, 'selected-team')
    assert.deepEqual(viewer?.uoaIdentity, identity)
    lanes.push(viewer?.rootMessageId)
    return { data: [{ role: 'assistant', deletedAt: null, createdAt: new Date(1).toISOString(),
      id: viewer?.rootMessageId ?? 'top-level', content: 'Valid caller reply' }] } as never
  })
  assert.deepEqual(lanes, [undefined, 'handoff'])
  assert.equal(replies.length, 2)
  assert.ok(replies.every((reply) => reply.text === 'Valid caller reply'))
})
