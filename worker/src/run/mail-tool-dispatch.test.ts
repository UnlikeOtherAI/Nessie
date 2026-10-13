import assert from 'node:assert/strict'
import test from 'node:test'
import { dispatchMailTool } from './mail-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

test('unattended Gmail suggestions correct provider draft detours before any side effect', async () => {
  const context = { runContext: { mailAutomation: true },
    get prisma() { return assert.fail('a route correction must not touch credentials, records or providers') } } as unknown as BuiltinToolRuntimeContext
  for (const tool of ['gmail_draft_create', 'gmail_draft_update']) {
    const result = await dispatchMailTool(tool, { body: 'Pojďme to domluvit pls' }, context, 'draft proposal')
    assert.equal(result?.success, false)
    assert.equal(result?.correctable, true)
    assert.match(result!.output, /mailbox_compose.*source:"gmail"/)
  }
})

test('direct human Gmail draft calls retain normal argument validation and action failures', async () => {
  for (const mailAutomation of [undefined, false]) {
    const context = { runContext: { mailAutomation } } as unknown as BuiltinToolRuntimeContext
    for (const tool of ['gmail_draft_create', 'gmail_draft_update']) {
      const result = await dispatchMailTool(tool, {}, context, 'human draft')
      assert.equal(result?.success, false)
      assert.equal(result?.failureKind, 'invalid_arguments')
      assert.equal(result?.correctable, undefined, 'only the unattended route is corrected')
    }
    const failedRead = await dispatchMailTool('gmail_thread_read', { threadId: 'thread' }, context, 'read')
    assert.equal(failedRead?.success, false)
    assert.equal(failedRead?.correctable, undefined, 'real identity/access failures stay visible')
  }
})

test('valid human Gmail drafts reach their existing provider-backed service and keep real failures unclassified', async () => {
  let attempted = 0
  const context = { runContext: { mailAutomation: false },
    actorContext: { actor: { actorType: 'user', actorId: '00000000-0000-4000-8000-000000000001' },
      actionContext: { effectiveUserId: '00000000-0000-4000-8000-000000000001' } },
    get prisma() { attempted += 1; throw new Error('Synthetic provider access failure') },
  } as unknown as BuiltinToolRuntimeContext
  for (const tool of ['gmail_draft_create', 'gmail_draft_update']) {
    const result = await dispatchMailTool(tool, { to: ['recipient@example.test'], subject: 'Human draft', body: 'Hello',
      ...(tool === 'gmail_draft_update' ? { draftId: '00000000-0000-4000-8000-000000000002' } : {}) }, context, 'human')
    assert.equal(result?.success, false)
    assert.equal(result?.correctable, undefined)
  }
  assert.equal(attempted, 2)
})
