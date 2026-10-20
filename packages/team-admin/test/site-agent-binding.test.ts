import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'

import { bindAgentToChannel } from '../src/agent-bindings.js'

test('an installation-owned agent cannot be bound by a guessed ordinary agent ID', async () => {
  let wroteBinding = false
  const prisma = {
    agent: {
      findFirst: async ({ where }: { where: Prisma.AgentWhereInput }) => {
        // The fixture represents a real site agent: Prisma returns it if the
        // direct binding query forgets the installation relation filter.
        return where.siteAgentInstallation ? null : {
          agentKind: 'standard', systemManaged: false, visibility: 'team',
          teamId: '71000000-0000-4000-8000-000000000003',
        }
      },
    },
    channel: { findFirst: async () => ({ systemChannelType: null, adminOnlyPosting: false }) },
    agentBinding: { createMany: async () => { wroteBinding = true } },
  } as unknown as PrismaClient
  const result = await bindAgentToChannel(prisma, {
    agentId: '71000000-0000-4000-8000-000000000005',
    channelId: '71000000-0000-4000-8000-000000000007',
    organizationId: '71000000-0000-4000-8000-000000000001',
    userId: '71000000-0000-4000-8000-000000000004',
  })
  assert.equal(result, null)
  assert.equal(wroteBinding, false)
})
