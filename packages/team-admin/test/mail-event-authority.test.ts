import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { authorizeMailEvents } from '../src/mail-event-authority.js'

const input = { organizationId: 'org', userId: 'owner', teamId: 'team' }

test('bound mail events without their captured source never consult a latest-login resolver', async () => {
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'bound-org' }) } } as unknown as PrismaClient
  const latest = async (): Promise<never> => { throw new Error('A replacement login must never supply authority') }
  assert.equal(await authorizeMailEvents(prisma, input, latest), 'denied')
  assert.equal(await authorizeMailEvents(prisma, { ...input, requireManager: true }, latest), 'denied')
  assert.equal(await authorizeMailEvents(prisma, { ...input, userId: null }, latest), 'denied')
})

test('legacy local mail events retain current team membership and shared manager checks', async () => {
  let active = true
  let member = true
  let role = 'member'
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    teamMember: { findUnique: async () => member ? { id: 'member' } : null },
    organizationMember: {
      findUnique: async () => ({ role, deactivatedAt: active ? null : new Date() }),
      findFirst: async () => active ? { role } : null,
    },
  } as unknown as PrismaClient
  assert.equal(await authorizeMailEvents(prisma, input), 'allowed')
  assert.equal(await authorizeMailEvents(prisma, { ...input, requireManager: true }), 'denied')
  role = 'admin'
  assert.equal(await authorizeMailEvents(prisma, { ...input, requireManager: true }), 'allowed')
  member = false
  assert.equal(await authorizeMailEvents(prisma, input), 'denied')
  member = true
  active = false
  assert.equal(await authorizeMailEvents(prisma, input), 'denied')
})
