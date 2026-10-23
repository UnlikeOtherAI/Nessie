import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { readTicketAuthorizerPeople, resolveTicketAuthorizerPerson } from '../src/control/ticket-authorizer-people.js'
import { HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import type { TicketWorkTrigger } from '../src/control/ticket-work-seam.js'

const id = '00000000-0000-4000-8000-000000000001'
const origin = { userId: id, organizationId: id, teamId: id, uoaIdentity: {
  subject: 'original', organizationId: 'org', teamId: 'team', tokenVersion: 1, assuranceCredentialId: id } }

test('ticket roster cannot borrow an ambient resolver or serialized owner grant', async () => {
  const prisma = {} as PrismaClient
  const trigger = { id, ownerOrigin: origin } as TicketWorkTrigger
  await assert.rejects(readTicketAuthorizerPeople(prisma, trigger),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'unavailable')
  const admission = Object.assign(async () => ({ status: 'unavailable' }),
    { assuranceResolver: {} }) as unknown as HumanAuthorityAdmission
  await assert.rejects(readTicketAuthorizerPeople(prisma, JSON.parse(JSON.stringify(trigger)), admission),
    (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied')
})

test('bound event people never use mirrored names or local roles without the authorizer roster', async () => {
  let localMembershipReads = 0
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    user: { findUnique: async () => ({ uoaSub: 'reader', displayName: 'obsolete mirror' }) },
    organizationMember: { findUnique: async () => { localMembershipReads++; return { role: 'owner' } } },
  } as unknown as PrismaClient
  const input = { organizationId: id, projectId: id, userId: id }
  await assert.rejects(resolveTicketAuthorizerPerson(prisma, input), HumanAuthorityDeferredError)
  const absent = await resolveTicketAuthorizerPerson(prisma,
    { ...input, ownerOrigin: origin, ownerPeople: new Map() })
  assert.deepEqual(absent, { name: null, editor: false })
  assert.equal(localMembershipReads, 0)
})
