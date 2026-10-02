import assert from 'node:assert/strict'
import test from 'node:test'

import { createConsumedSourceSink } from './disclosure-basis.js'
import { maybeAuthorizeDisclosureShare } from './disclosure-share-authorization.js'
import type { RunContext } from './types.js'
import {
  createOriginalAuthorityFixture,
  installOriginalAuthorityEnvironment,
} from '../original-authority.test-support.js'

const ORGANIZATION = '00000000-0000-4000-8000-000000000010'
const TEAM = '00000000-0000-4000-8000-000000000011'
const AUTHOR = '11111111-1111-4111-8111-111111111111'
const CHANNEL = '22222222-2222-4222-8222-222222222222'
const THREAD = '33333333-3333-4333-8333-333333333333'

installOriginalAuthorityEnvironment((operation, input) => {
  if (operation === 'auth_get_local_directory_profile'
    && input['purpose'] === 'current_team_descriptor') return { name: 'Fixture Team' }
  return undefined
})

const context = (): RunContext => {
  const consumedSources = createConsumedSourceSink()
  consumedSources.addPrivateConversationSource({
    sourceAuthorUserId: AUTHOR,
    sourceChannelId: CHANNEL,
  })
  return {
    channel: { organizationId: ORGANIZATION, teamId: TEAM },
    consumedSources,
    run: { threadId: THREAD },
  } as RunContext
}

const rawHumanMessage = (content: string) => ({
  agentId: null,
  content,
  metadata: null,
  onBehalfOfUserId: null,
  role: 'user',
  userId: AUTHOR,
})

const destinationPrisma = (message: ReturnType<typeof rawHumanMessage>) => ({
  channel: {
    findFirst: async ({ where }: { where: { id: string; organizationId: string } }) => {
      assert.equal(where.id, CHANNEL)
      assert.equal(where.organizationId, ORGANIZATION)
      return ({
      id: CHANNEL,
      label: 'Group',
      organizationId: ORGANIZATION,
      systemChannelType: null,
      team: { name: 'Team', project: { name: 'Project' } },
      teamId: TEAM,
      type: 'standard',
      })
    },
    findUnique: async () => ({ agentBindings: [], organizationId: ORGANIZATION }),
  },
  message: { findFirst: async () => message },
  thread: {
    findFirst: async () => ({ id: THREAD }),
    findUnique: async () => ({ id: THREAD, title: 'General' }),
  },
})

test('a delegated user-message cannot mint automatic private-conversation consent', async () => {
  let utilityCalled = false
  const allowed = await maybeAuthorizeDisclosureShare({
    actorContext: {
      actionContext: { effectiveUserId: AUTHOR },
      actor: { actorId: AUTHOR, actorType: 'user', roles: [] },
    } as never,
    args: { content: 'private details', channelId: CHANNEL },
    context: context(),
    prisma: {
      message: {
        findFirst: async () => ({
          agentId: null,
          content: 'Can you share this with the group?',
          metadata: { delegatedByAgentId: 'agent-1', delegatedFromRunId: 'run-1' },
          onBehalfOfUserId: null,
          role: 'user',
          userId: AUTHOR,
        }),
      },
    } as never,
    runUtility: async () => {
      utilityCalled = true
      return '{"share":true}'
    },
    toolName: 'send_message',
    triggerMessageId: '44444444-4444-4444-8444-444444444444',
  })

  assert.equal(allowed, false)
  assert.equal(utilityCalled, false)
})

test('a raw human request remains eligible for the exact model judgement', async () => {
  const authority = await createOriginalAuthorityFixture({
    organizationId: ORGANIZATION,
    teamId: TEAM,
    principalKind: 'user',
    principalId: AUTHOR,
  })
  let utilityCalled = false
  const allowed = await authority.run(() =>
    maybeAuthorizeDisclosureShare({
      actorContext: {
        actionContext: { effectiveUserId: AUTHOR },
        actor: { actorId: AUTHOR, actorType: 'user', roles: [] },
        tenant: { organizationId: ORGANIZATION, teamId: TEAM },
      } as never,
      args: { content: 'private details', channelId: CHANNEL },
      context: context(),
      prisma: destinationPrisma(rawHumanMessage('Can you share this with the group?')) as never,
      runUtility: async () => {
        utilityCalled = true
        return '{"share":true}'
      },
      toolName: 'send_message',
      triggerMessageId: '44444444-4444-4444-8444-444444444444',
    }),
  )

  assert.equal(allowed, true)
  assert.equal(utilityCalled, true)
})
