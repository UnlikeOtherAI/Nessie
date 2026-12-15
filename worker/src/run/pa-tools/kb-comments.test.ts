import assert from 'node:assert/strict'
import test from 'node:test'
import { parseOrganizationId, parseTeamId, parseUserId } from '@nessie/schemas'

import { createConsumedSourceSink } from '../execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { assertAnnotationReleasable } from './kb-comments.js'

/*
 * A document's comments and notes take a shared agent's private conversation
 * only on requester authority
 * (docs/standards/disclosure-boundaries/requester-authority.md). The release
 * itself reads the store and is proven against Postgres
 * (worker/test/db/project-write-recall.test.ts); these are the structural cases.
 */

const ORG = '11111111-1111-4111-8111-111111111111'
const TEAM = '22222222-2222-4222-8222-222222222222'
const PERSON = '33333333-3333-4333-8333-333333333333'
const DM = '44444444-4444-4444-8444-444444444444'

const run = (input: { agentKind?: 'shared' | 'personal_assistant'; privateRead?: boolean } = {}) => {
  const consumedSources = createConsumedSourceSink()
  consumedSources.add({ scopeType: 'team', scopeId: TEAM })
  if (input.privateRead) {
    consumedSources.addPrivateConversationSource({ sourceAuthorUserId: PERSON, sourceChannelId: DM })
  }
  return {
    agentId: '55555555-5555-4555-8555-555555555555',
    agentKind: input.agentKind ?? 'shared',
    actorContext: {
      actor: { actorType: 'agent', actorId: '55555555-5555-4555-8555-555555555555', roles: [] },
      tenant: { organizationId: parseOrganizationId(ORG), teamId: parseTeamId(TEAM) },
      actionContext: { requestId: 'kb-comments-test', effectiveUserId: parseUserId(PERSON) },
    },
    channel: { id: DM, organizationId: parseOrganizationId(ORG), owningTeamId: TEAM },
    consumedSources,
    // Nothing here may reach the store: a refusal's audit record is best effort.
    prisma: {},
    run: { id: '66666666-6666-4666-8666-666666666666', messageId: 'message', threadId: 'thread' },
  } as unknown as BuiltinToolRuntimeContext
}

test('a comment with no private conversation read, or the Personal Assistant’s, needs nobody', async () => {
  await assertAnnotationReleasable(run(), 'kb_comment_add')
  await assertAnnotationReleasable(run({ agentKind: 'personal_assistant', privateRead: true }), 'kb_note_add')
})

test('a shared agent’s private read goes into a comment only with somebody asking', async () => {
  // A schedule or a trigger: nobody's turn is open.
  await assert.rejects(assertAnnotationReleasable(run({ privateRead: true }), 'kb_comment_reply'),
    /reads this document’s comments and notes, so nothing was added\. A person who may read that source/)
})
