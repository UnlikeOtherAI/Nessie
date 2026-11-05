import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { DeepCrmMcpIdentityService, PreparedSavedActorAuthority } from '@nessie/runtime'
import { NEWSLETTER_CONSENT_DEEPCRM_ATTRIBUTES as CONSENT, type AuthorizedActionContext } from '@nessie/schemas'
import type { CustomerAuthority, OutreachClaim } from '@nessie/team-admin'

import { createOutreachConsentReader } from './consent.js'

const epoch = { id: 'epoch', batchId: 'batch', organizationId: 'org', teamId: 'team', userId: 'sender',
  endpointId: 'endpoint', actorContext: {} }
const mapping: CustomerAuthority & { id: string } = { id: 'crm', provider: 'deepcrm', organizationId: 'org',
  teamId: 'team', externalOrgId: 'uoa-org', externalTeamId: 'uoa-team', connectionRef: 'deep-crm',
  objectType: 'person', displayNameAttribute: 'name', emailAttribute: null, phoneAttribute: null }
const claim: OutreachClaim = { id: 'recipient', authorityId: 'crm', providerRecordId: 'record', batchId: 'batch',
  claimedAt: new Date().toISOString(), address: 'person@example.test', name: 'Person', language: 'en',
  fields: {}, contactId: null }
const actorContext = { actionContext: { requestId: 'original-request', uoaIdentity: { subject: 'original-subject',
  tokenVersion: 7, organizationId: 'uoa-org', teamId: 'uoa-team' } } } as AuthorizedActionContext
const authority = { decision: { status: 'allowed' }, actorContext } as PreparedSavedActorAuthority

test('consent reads use the original person and exact CRM team, and never reuse the prior answer', async () => {
  const headers: Parameters<DeepCrmMcpIdentityService['humanToolCallHeaders']>[0][] = []
  const queries: unknown[] = []
  const identity: DeepCrmMcpIdentityService = { appCredentialHeaders: () => ({ Authorization: 'Bearer fixture-only' }),
    humanToolCallHeaders: async (input: Parameters<DeepCrmMcpIdentityService['humanToolCallHeaders']>[0]) => {
      headers.push(input); return {}
    },
    agentToolCallHeaders: async () => { throw Error('consent is never read as an agent') },
    subjectToolCallHeaders: () => { throw Error('consent is never read as a subject act') },
    listCallHeaders: async () => { throw Error('consent is a record read, never a listing') },
  }
  let state = 'confirmed'
  let calls = 0
  const read = createOutreachConsentReader({
    prisma: { commsCrmAuthority: { findMany: async (query: unknown) => {
      queries.push(query); return [mapping]
    } } } as unknown as PrismaClient,
    deepCrm: { identity, mcpUrl: 'https://deepcrm.example.test/mcp' },
    secretResolver: { resolve: async () => { throw Error('DeepCRM never reads a stored CRM credential') } },
    callTool: async ({ toolName, args }) => {
      calls += 1
      assert.equal(toolName, 'crm_record_get')
      assert.deepEqual(args, { id: 'record' })
      return { isError: false, content: [], structuredContent: { record: { id: 'record', display_name: 'Person',
        data: { [CONSENT.state]: state } } } }
    },
  })
  assert.equal((await read({ authority, claims: [claim], epoch })).get(claim.id)?.state, 'confirmed')
  state = 'declined'
  assert.equal((await read({ authority, claims: [claim], epoch })).get(claim.id)?.state, 'declined')
  assert.equal(calls, 2)
  assert.deepEqual(queries[0], { where: { id: { in: ['crm'] }, organizationId: 'org', teamId: 'team' } })
  for (const call of headers) {
    assert.deepEqual(call.identity, { subject: 'original-subject', tokenVersion: 7 })
    assert.deepEqual(call.team, { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
    assert.equal(call.requestId, 'original-request')
  }
})

test('a recipient outside the sender team or without the original authority is refused before CRM I/O', async () => {
  let called = false
  const read = createOutreachConsentReader({
    prisma: { commsCrmAuthority: { findMany: async () => [] } } as unknown as PrismaClient,
    deepCrm: { identity: null, mcpUrl: 'https://deepcrm.example.test/mcp' },
    secretResolver: { resolve: async () => null }, callTool: async () => {
      called = true; return { isError: false, content: [] }
    },
  })
  await assert.rejects(read({ authority, claims: [claim], epoch }), { code: 'UNAUTHORIZED' })
  await assert.rejects(read({ authority: { ...authority, actorContext: undefined }, claims: [claim], epoch }),
    { code: 'UNAUTHORIZED' })
  assert.equal(called, false)
})
