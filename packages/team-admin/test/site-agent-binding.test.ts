import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'

import { bindAgentToChannel } from '../src/agent-bindings.js'

const organizationId = '71000000-0000-4000-8000-000000000001'
const teamId = '71000000-0000-4000-8000-000000000003'
const userId = '71000000-0000-4000-8000-000000000004'
const agentId = '71000000-0000-4000-8000-000000000005'
const channelId = '71000000-0000-4000-8000-000000000007'
const input = { organizationId, userId, agentId, channelId }

const fixture = (installed: boolean, conversationEnabled = false) => {
  const bindings: Array<{ agentId: string; channelId: string }> = []
  const row = {
    id: agentId, organizationId, teamId, agentKind: 'shared', systemManaged: false, visibility: 'team',
    name: 'Binding fixture', role: 'Support', status: 'idle', surfacePolicy: 'shared', delegationMode: 'none',
    ownerUserId: null, parentAgentId: null, provider: null, model: null, modelSubscriptionId: null,
    systemPrompt: null, effort: 'medium', todosEnabled: false, avatarAttachmentId: null,
    createdAt: new Date('2026-10-20T00:00:00Z'), updatedAt: new Date('2026-10-20T00:00:00Z'),
  }
  const prisma = {
    agent: {
      findFirst: async ({ where }: { where: Prisma.AgentWhereInput }) => {
        if (where.id !== agentId || where.organizationId !== organizationId) return null
        const relation = where.siteAgentInstallation
        // Prisma's nullable one-to-one predicates have opposite meanings.
        // A missing/reversed exclusion must return the installed row and fail the refusal test.
        if (relation !== undefined) {
          if (relation === null) { if (installed) return null }
          else if (Object.keys(relation).length === 1 && 'is' in relation && relation.is === null) {
            if (installed) return null
          } else if (Object.keys(relation).length === 1 && 'isNot' in relation
            && JSON.stringify(relation.isNot) === '{"conversationEnabled":false}') {
            if (installed && !conversationEnabled) return null
          } else if (Object.keys(relation).length === 1 && 'isNot' in relation && relation.isNot === null) {
            if (!installed) return null
          } else assert.fail('The binding fixture does not implement this relation predicate')
        }
        return { ...row, bindings: bindings.filter((binding) => binding.agentId === agentId) }
      },
    },
    channel: { findFirst: async () => ({ id: channelId, systemChannelType: null, adminOnlyPosting: false }) },
    agentBinding: { createMany: async (args: {
      data: Array<{ agentId: string; channelId: string }>; skipDuplicates: boolean
    }) => {
      assert.equal(args.skipDuplicates, true)
      bindings.push(...args.data)
    } },
  } as unknown as PrismaClient
  return { prisma, bindings }
}

test('an installation-owned agent cannot be bound by a guessed ordinary agent ID', async () => {
  const f = fixture(true)
  const result = await bindAgentToChannel(f.prisma, input)
  assert.equal(result, null)
  assert.deepEqual(f.bindings, [])
})

test('an ordinary team agent without an installation still binds through the same entry point', async () => {
  const f = fixture(false)
  const result = await bindAgentToChannel(f.prisma, input)
  assert.ok(result)
  assert.equal(result.id, agentId)
  assert.deepEqual(result.channelIds, [channelId])
  assert.deepEqual(f.bindings, [{ agentId, channelId }])
})


test('an opted-in website agent binds through the ordinary team entry point', async () => {
  const f = fixture(true, true)
  const result = await bindAgentToChannel(f.prisma, input)
  assert.ok(result)
  assert.deepEqual(f.bindings, [{ agentId, channelId }])
})
