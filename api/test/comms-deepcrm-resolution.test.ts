import assert from 'node:assert/strict'
import { test } from 'node:test'

import { UoaDelegatedIdentityError, type DeepCrmMcpIdentityService } from '@nessie/runtime'

import { CustomerProviderError } from '../src/sections/comms/services/comms/customer-provider.js'
import {
  resolveCustomerProvider, type CustomerAuthority, type CustomerViewer,
} from '../src/sections/comms/services/comms/customer-provider-resolution.js'

const authority: CustomerAuthority = {
  provider: 'deepcrm',
  organizationId: '00000000-0000-4000-8000-000000000001',
  teamId: '00000000-0000-4000-8000-000000000003',
  externalOrgId: 'uoa-org',
  externalTeamId: 'uoa-crm-team',
  connectionRef: 'deep-crm',
  objectType: 'person',
  displayNameAttribute: 'name',
  emailAttribute: null,
}

const viewer: CustomerViewer = {
  userId: '00000000-0000-4000-8000-000000000009',
  uoaIdentity: { subject: 'uoa-user', organizationId: 'uoa-org', teamId: 'uoa-session-team', tokenVersion: 7 },
  requestId: 'request-1',
}

const identity = (headers: DeepCrmMcpIdentityService['humanToolCallHeaders']): DeepCrmMcpIdentityService => ({
  appCredentialHeaders: () => ({ Authorization: 'Bearer dck_test' }),
  humanToolCallHeaders: headers,
  // A customer screen is a person's own click: the agent and listing calls
  // must never be reached from it.
  agentToolCallHeaders: async () => { throw new Error('a customer screen never signs as an agent') },
  listCallHeaders: async () => { throw new Error('a customer screen reads records, never listings') },
})

const resolve = (input: { viewer?: CustomerViewer; identity?: DeepCrmMcpIdentityService | null }) =>
  resolveCustomerProvider({
    authority,
    viewer: input.viewer ?? viewer,
    secretResolver: { resolve: async () => null },
    deepCrm: {
      mcpUrl: 'https://api.deepcrm.live/mcp',
      identity: input.identity === undefined ? identity(async () => ({})) : input.identity,
    },
  })

const refusedWith = (code: CustomerProviderError['code']) => (error: unknown) =>
  error instanceof CustomerProviderError && error.code === code

test('an instance without Nessie\'s DeepCRM app key says DeepCRM is unavailable', async () => {
  await assert.rejects(resolve({ identity: null }), refusedWith('UNAVAILABLE'))
})

test('a reader without a current UOA session for the team\'s organisation is refused', async () => {
  await assert.rejects(resolve({ viewer: { ...viewer, uoaIdentity: undefined } }), refusedWith('UNAUTHORIZED'))
  await assert.rejects(resolve({
    viewer: { ...viewer, uoaIdentity: { ...viewer.uoaIdentity!, tokenVersion: null } },
  }), refusedWith('UNAUTHORIZED'))
  await assert.rejects(resolve({
    viewer: { ...viewer, uoaIdentity: { ...viewer.uoaIdentity!, organizationId: 'another-org' } },
  }), refusedWith('UNAUTHORIZED'))
})

test('each call asks for the reader\'s delegation on the authority\'s UOA team', async () => {
  const asked: Parameters<DeepCrmMcpIdentityService['humanToolCallHeaders']>[0][] = []
  const provider = await resolve({
    identity: identity(async (call) => {
      asked.push(call)
      throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'stop before the network', {
        kind: 'unreachable',
      })
    }),
  })
  await assert.rejects(provider.get('record-1'), refusedWith('UNAVAILABLE'))
  assert.equal(asked.length, 1)
  assert.deepEqual(asked[0], {
    identity: { subject: 'uoa-user', tokenVersion: 7 },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' },
    audience: 'https://api.deepcrm.live/mcp',
    tool: 'crm_record_get',
    args: { id: 'record-1' },
    requestId: 'request-1',
  })
})

test('UOA refusing the person asks them to sign in; a refused deployment is an outage', async () => {
  const refusing = (code: string | null) => identity(async () => {
    throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'refused', {
      kind: 'refused', status: 403, code,
    })
  })
  const person = await resolve({ identity: refusing('TOKEN_EXCHANGE_SUBJECT_FORBIDDEN') })
  await assert.rejects(person.list({ limit: 5 }), refusedWith('UNAUTHORIZED'))
  const originalError = console.error
  console.error = () => undefined
  try {
    const deployment = await resolve({ identity: refusing(null) })
    await assert.rejects(deployment.list({ limit: 5 }), refusedWith('UNAVAILABLE'))
  } finally {
    console.error = originalError
  }
})
