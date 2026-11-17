import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { CommsEndpointAgentError, setCommsEndpointAgentAccess } from '@nessie/team-admin'

import { runEmailAccountClientsAccessTool } from '../src/run/pa-tools/email-account-clients-access.js'
import type { BuiltinToolRuntimeContext } from '../src/run/tool-types.js'
import { enableClientsWriters } from './clients-writers.js'

/*
 * The readers release (`NESSIE_CLIENTS_WRITERS` unset, docs/deployment/configuration.md):
 * the Personal Assistant's channel-access tool and the one writer behind every
 * entry point refuse to store the Reads only role, before they read anything.
 */

const untouched = new Proxy({}, { get: () => { throw new Error('the refusal reads nothing') } })
const refusedRole = (error: unknown) => error instanceof CommsEndpointAgentError
  && error.code === 'ROLE_NOT_AVAILABLE' && /Reads only/.test(error.message)

test('the Personal Assistant\'s channel-access tool refuses the read role while the writers are held back', async () => {
  await assert.rejects(runEmailAccountClientsAccessTool(untouched as BuiltinToolRuntimeContext,
    { accountId: '11111111-1111-4111-8111-111111111111', agentId: '22222222-2222-4222-8222-222222222222',
      mode: 'read' }), refusedRole)
})

test('the one writer refuses the read role while the writers are held back, and only that role', async (t) => {
  const input = { organizationId: 'org-1', endpointId: 'endpoint-1', agentId: 'agent-1', actorUserId: 'user-1' }
  await assert.rejects(setCommsEndpointAgentAccess(untouched as PrismaClient, { ...input, mode: 'read' }), refusedRole)
  // Another role goes on to read the channel; here that is the untouched database.
  await assert.rejects(setCommsEndpointAgentAccess(untouched as PrismaClient, { ...input, mode: 'draft' }),
    /the refusal reads nothing/)
  enableClientsWriters(t)
  await assert.rejects(setCommsEndpointAgentAccess(untouched as PrismaClient, { ...input, mode: 'read' }),
    /the refusal reads nothing/, 'with the writers on, read goes on to the channel like any role')
})
