import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'
import { admitRegisteredCallerId } from '../src/services/voice/telephony/phone-caller-admission.js'

test('a verified saved number admits one lower-assurance call without another code', async () => {
  const call = { id: randomUUID(), organizationId: randomUUID(), teamId: randomUUID(),
    accountSid: `AC${'a'.repeat(32)}`, providerCallSid: `CA${'b'.repeat(32)}`,
    fromNumber: '+447700900123', direction: 'inbound', endedAt: null,
    proofState: 'unstarted', callerSubject: null, callerTokenVersion: null,
    callerProofExpiresAt: null } as PhoneCall
  const lookup = { authentication: 'none' as const,
    match: { state: 'verified' as const, subject: 'member-1', verifiedAt: new Date().toISOString() } }
  let writes = 0
  const prisma = { phoneCall: { updateMany: async ({ data }: { data: Partial<PhoneCall> }) => {
    writes += 1
    Object.assign(call, data)
    return { count: 1 }
  }, findUnique: async () => call } } as unknown as PrismaClient
  let admissions = 0
  const service = { callAdmission: async () => {
    admissions += 1
    return { status: 'admitted' as const, authentication: 'registered_caller_id' as const,
      assurance: 'registered_caller_id' as const, possession_verified_this_call: false as const,
      subject: 'member-1', tokenVersion: 2, organisationId: call.organizationId,
      teamId: call.teamId, callId: call.id, issuedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 300_000).toISOString() }
  } }
  assert.equal(await admitRegisteredCallerId({ prisma, call, lookup, service }), true)
  assert.equal(call.proofState, 'registered_caller_id')
  assert.equal(call.callerSubject, 'member-1')
  assert.equal(await admitRegisteredCallerId({ prisma, call, lookup, service }), true)
  assert.equal(admissions, 2)
  assert.equal(writes, 2)
  assert.equal(await admitRegisteredCallerId({ prisma, call,
    lookup: { ...lookup, match: { ...lookup.match, subject: 'different-member' } }, service }), false)
  assert.equal(admissions, 2)
})
