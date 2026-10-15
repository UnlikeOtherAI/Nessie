import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { resolveMailboxDisplayName } from '../src/agent-mailbox-display.js'

const identity = { subject: 'person-subject', organizationId: 'org-subject',
  teamId: 'team-subject', tokenVersion: 4 } as UoaSessionIdentity
const input = { agentId: 'pa', organizationId: 'local-org', principalUserId: 'local-person',
  displayName: 'Stale copied profile', uoaIdentity: identity }
const prisma = {
  agent: { findUniqueOrThrow: async () => ({ agentKind: 'personal_assistant' }) },
  user: { findUnique: async () => ({ uoaSub: identity.subject }) },
  personalAssistantMailAssignment: { findUnique: async () => ({ collision: 2 }) },
} as unknown as PrismaClient

test('PA sender follows UOA rename while its stable collision number remains', async () => {
  let currentName = 'Jane Smith'
  const deps = { readMembers: async () => ({
    items: [{ uoaSub: identity.subject, displayName: currentName }], meta: { hasMore: false },
  }) }
  assert.equal(await resolveMailboxDisplayName(prisma, input, deps), 'Jane Smith.PA (2)')
  currentName = 'Žaneta Smith'
  assert.equal(await resolveMailboxDisplayName(prisma, input, deps), 'Žaneta Smith.PA (2)')
})

test('PA sender cannot use another principal’s assertion or an absent UOA name', async () => {
  await assert.rejects(resolveMailboxDisplayName(prisma, {
    ...input, uoaIdentity: { ...identity, subject: 'another-person' },
  }), /does not match/)
  await assert.rejects(resolveMailboxDisplayName(prisma, input, {
    readMembers: async () => ({ items: [], meta: { hasMore: false } }),
  }), /unavailable from UnlikeOtherAI/)
})
