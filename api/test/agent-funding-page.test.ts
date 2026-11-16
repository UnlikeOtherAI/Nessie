import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AgentModelFundingSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { readAgentModelFunding } from '../src/services/agent-funding-presentation.js'

const organizationId = '74000000-0000-4000-8000-000000000021'
const userId = '74000000-0000-4000-8000-000000000022'
const agentId = '74000000-0000-4000-8000-000000000023'
const bindingId = '74000000-0000-4000-8000-000000000024'
const hostId = '74000000-0000-4000-8000-000000000025'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId }, actionContext: { requestId: 'funding-page' } })
const noDirectory = { personDisplays: { resolve: async () => assert.fail('a current choice needs no option attribution'),
  invalidateOrganization: () => undefined } }

test('current model display does not enumerate subscriptions or contact a provider', async () => {
  let probes = 0
  const prisma = {
    modelSubscriptionAgentGrant: { findUnique: async () => { probes++; return null } },
    agent: { findUnique: async () => { probes++; return { provider: 'subscription/test', model: 'chosen',
      ownerUserId: userId, modelSubscriptionId: bindingId, localInferenceBindingId: null } } },
    modelSubscription: { findMany: async () => assert.fail('the catalogue belongs to the picker') },
  } as unknown as PrismaClient
  const result = AgentModelFundingSchema.parse(await readAgentModelFunding(prisma, actor,
    { agentId, systemManaged: false, teamId: null }, noDirectory))
  assert.equal(probes, 2)
  assert.equal(result.displayModel?.model, 'chosen')
  assert.deepEqual(result.options, [])
})

test('an owner current local label carries the saved host and manifest without listing hosts', async () => {
  let bindings = 0
  const prisma = {
    modelSubscriptionAgentGrant: { findUnique: async () => null },
    agent: { findUnique: async () => ({ provider: 'local/ollama', model: 'chosen', ownerUserId: userId,
      localInferenceBindingId: bindingId }) },
    agentLocalInferenceBinding: { findFirst: async (query: { where: unknown }) => {
      bindings++
      assert.deepEqual(query.where, { id: bindingId, organizationId, agentId, scopeUserId: '' })
      return { id: bindingId, hostId, manifestDigest: 'a'.repeat(64), modelName: 'chosen',
        inferenceSource: null, capabilitySnapshot: {}, numCtx: 8192 }
    } },
  } as unknown as PrismaClient
  const result = AgentModelFundingSchema.parse(await readAgentModelFunding(prisma, actor,
    { agentId, systemManaged: false, teamId: null }, noDirectory))
  assert.equal(bindings, 1)
  assert.equal(result.current, null, 'the shared record display does not create a private funding grant')
  assert.equal(result.displayModel?.localInferenceHostId, hostId)
  assert.equal(result.displayModel?.localManifestDigest, 'a'.repeat(64))
})

test('reading a teammate agent does not reveal their local host through current-model metadata', async () => {
  const prisma = {
    modelSubscriptionAgentGrant: { findUnique: async () => null },
    agent: { findUnique: async () => ({ provider: 'local/ollama', model: 'chosen', ownerUserId: agentId,
      localInferenceBindingId: bindingId }) },
    agentLocalInferenceBinding: { findFirst: async () => assert.fail('the reader does not own this local choice') },
  } as unknown as PrismaClient
  const result = await readAgentModelFunding(prisma, actor,
    { agentId, systemManaged: false, teamId: null }, noDirectory)
  assert.equal(result.displayModel, null)
})
