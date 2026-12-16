import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { QueueRetryAfterError } from '@nessie/runtime'
import { conversationReturn } from '../delegation/conversation-return.js'
import { assertDelegationLineageReadable, prepareDelegationViewer } from '../delegation/records.js'

const userId = randomUUID()
const organizationId = randomUUID()
const channelId = randomUUID()
const threadId = randomUUID()
const actorContext = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: userId },
  tenant: { organizationId, channelId, teamId: randomUUID() },
  actionContext: { requestId: randomUUID(), threadId, effectiveUserId: userId, uoaIdentity: {
    subject: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(), tokenVersion: 1,
    assuranceCredentialId: randomUUID(),
  } },
})

for (const room of ['PA presence', 'PA principal', 'dashboard', 'client_channel']) {
  test(room + ' keeps its existing delegation return route', async () => {
    const source = { requestingUserId: userId, depth: 1, returnThreadId: threadId, organizationId, actorContext }
    const presence = room === 'PA presence' || room === 'PA principal'
    const root = { id: randomUUID(), principalUserId: presence ? userId : null,
      agent: { agentKind: room === 'PA presence' ? 'personal_assistant' : 'shared' },
      thread: { channelId, channel: { dashboardId: room === 'dashboard' ? randomUUID() : null,
        systemChannelType: room === 'client_channel' ? room : null } },
      triggerMessage: { id: randomUUID(), role: 'user', agentId: null, onBehalfOfUserId: null, threadId,
        userId: presence ? randomUUID() : userId } }
    const db = { run: { findFirst: async () => root } }
    assert.equal(await conversationReturn(db as never, source as never), null)
  })
}

for (const status of ['expired', 'unavailable']) {
  test(status + ' UOA evidence defers the return instead of confirming denial', async () => {
    const admission = { prepare: async () => ({ decision: { status: 'allowed' }, receipt: {} }),
      consume: async () => ({ status }) }
    const sourceActor = await prepareDelegationViewer({ actorContext, humanAuthorityAdmission: admission as never })
    const record = { requestingUserId: userId, actorContext }
    await assert.rejects(assertDelegationLineageReadable({} as never, record as never, {
      basis: [], privateSources: [],
    }, { sourceActor }), error =>
      error instanceof QueueRetryAfterError && error.message === 'SPECIALIST_AUTHORITY_UNAVAILABLE')
  })
}

test('a return viewer requests enough authority to cover the commit', async () => {
  let minimum = 0
  const admission = { prepare: async (_scope: unknown, options?: { minRemainingMs?: number }) => {
    minimum = options?.minRemainingMs ?? 0
    return { decision: { status: 'allowed' }, receipt: {} }
  } }
  await prepareDelegationViewer({ actorContext, humanAuthorityAdmission: admission as never })
  assert(minimum >= 20_000)
})
