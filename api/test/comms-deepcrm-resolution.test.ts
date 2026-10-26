import assert from 'node:assert/strict'
import { test } from 'node:test'

import { UoaDelegatedIdentityError, type DeepCrmMcpIdentityService } from '@nessie/runtime'

import { CustomerProviderError, type CustomerAuthority } from '@nessie/team-admin'
import { createDeepCrmHumanCall } from '../src/services/comms/deepcrm-human-call.js'
import { resolveCustomerProvider, type CustomerViewer } from '../src/services/comms/customer-provider-resolution.js'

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
  subjectToolCallHeaders: () => { throw new Error('a customer screen is a person, never a subject’s own act') },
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

test('the shared human transport refuses an unbound UOA team before asking for delegation', () => {
  let asked = false
  const connection = { mcpUrl: 'https://api.deepcrm.live/mcp', identity: identity(async () => {
    asked = true
    return {}
  }) }
  for (const team of [{ externalOrgId: null, externalTeamId: 'uoa-team' },
    { externalOrgId: 'uoa-org', externalTeamId: null }]) {
    assert.throws(() => createDeepCrmHumanCall({ viewer, team, connection }), refusedWith('UNAVAILABLE'))
  }
  assert.equal(asked, false)
})

test('a continued CRM call asks for the same current human and exact external team', async () => {
  const asked: Parameters<DeepCrmMcpIdentityService['humanToolCallHeaders']>[0][] = []
  const call = createDeepCrmHumanCall({ viewer,
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' },
    connection: { mcpUrl: 'https://api.deepcrm.live/mcp', identity: identity(async (input) => {
      asked.push(input)
      throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'stop before the network', {
        kind: 'unreachable',
      })
    }) },
  })
  const args = { object_type: 'company', attribute: 'income' }
  await assert.rejects(call('crm_attribute_archive', args, {
    requestState: 'opaque-state', inputResponses: { confirm: { action: 'accept', content: { confirmed: true } } },
  }), refusedWith('UNAVAILABLE'))
  assert.deepEqual(asked, [{
    identity: { subject: 'uoa-user', tokenVersion: 7 },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' },
    audience: 'https://api.deepcrm.live/mcp', tool: 'crm_attribute_archive', args, requestId: 'request-1',
  }])
})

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


test('human CRM reads and creates preserve the caller assurance custody reference', async () => {
  let captured: Parameters<DeepCrmMcpIdentityService['humanToolCallHeaders']>[0] | undefined
  const call = createDeepCrmHumanCall({ viewer: { ...viewer, uoaIdentity: { ...viewer.uoaIdentity!,
    assuranceCredentialId: '00000000-0000-4000-8000-000000000123' } },
    team: { externalOrgId: 'uoa-org', externalTeamId: 'uoa-crm-team' },
    connection: { mcpUrl: 'https://api.deepcrm.live/mcp', identity: identity(async input => {
      captured = input
      throw new UoaDelegatedIdentityError('UOA_TOKEN_EXCHANGE_FAILED', 'stop before transport', { kind: 'unreachable' })
    }) },
  })
  for (const [tool, args] of [['crm_record_get', { id: 'record-1' }],
    ['crm_record_create', { object_type: 'company', values: { name: 'Synthetic only' } }]] as const) {
    await assert.rejects(call(tool, args), refusedWith('UNAVAILABLE'))
    assert.equal(captured?.identity.assuranceCredentialId, '00000000-0000-4000-8000-000000000123')
    assert.equal(captured?.tool, tool)
    assert.deepEqual(captured?.args, args)
  }
})
