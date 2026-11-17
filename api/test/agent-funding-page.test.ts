import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AgentModelFundingSchema, AuthorizedActionContextSchema } from '@nessie/schemas'
import { readAgentModelFunding } from '../src/services/agent-funding-presentation.js'
import { readAgentDocuments } from '../src/routes/agent-documents.js'
import { createAgentPageRead, type AgentPageRead } from '../src/routes/agent-page-read.js'
import { createAgentStoreDeps } from '../src/routes/agent-store.js'
import type { RouteDeps } from '../src/routes/types.js'

const organizationId = '74000000-0000-4000-8000-000000000021'
const userId = '74000000-0000-4000-8000-000000000022'
const agentId = '74000000-0000-4000-8000-000000000023'
const bindingId = '74000000-0000-4000-8000-000000000024'
const hostId = '74000000-0000-4000-8000-000000000025'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  tenant: { organizationId }, actionContext: { requestId: 'funding-page' } })
const noDirectory = { personDisplays: { resolve: async () => assert.fail('a current choice needs no option attribution'),
  invalidateOrganization: () => undefined } }

test('a funded current model defers all supplier attribution to the picker, including on a cold cache', async () => {
  let directoryReads = 0
  const forbidden = async () => { directoryReads++; throw new Error('unexpected attribution read') }
  const prisma = {
    modelSubscriptionAgentGrant: { findUnique: async () => ({ provider: 'subscription/test', model: 'chosen',
      subscriptionId: bindingId, supplierUserId: userId, version: bindingId }) },
    agent: { findUnique: async () => assert.fail('the page already resolved the agent facts') },
    organization: { findUnique: forbidden },
    modelSubscription: { findMany: async () => assert.fail('the catalogue belongs to the picker') },
  } as unknown as PrismaClient
  const result = AgentModelFundingSchema.parse(await readAgentModelFunding(prisma, actor,
    { agentId, systemManaged: false, teamId: null, agent: null }, {
      personDisplays: { resolve: forbidden, invalidateOrganization: () => undefined }, readDirectory: forbidden,
    }))
  assert.equal(directoryReads, 0, 'display exceptions must not conceal an attempted network read')
  assert.equal(result.current?.model, 'chosen')
  assert.equal(result.current?.modelSubscriptionId, bindingId)
  assert.equal(result.version, bindingId, 'grant versions are UUID strings in the database and response')
  assert.equal(result.current?.fundingOwnerName, undefined)
  assert.deepEqual(result.options, [])
})

test('a page with no document home reports the absence without provisioning or migrating', async () => {
  const prisma = new Proxy({}, { get: (_target, key) => assert.fail(`unexpected database access: ${String(key)}`) })
  const deps = { prisma, knowledgeProvider: {} } as unknown as RouteDeps
  const read = { accessible: async () => true,
    agentFacts: async () => ({ id: agentId, organizationId, systemManaged: false }),
    documentHome: async () => null,
  } as unknown as AgentPageRead
  assert.deepEqual(await readAgentDocuments(deps, actor, agentId, read), { space: null })
})

test('documents and publication share the request home lookup, including an absent home', async () => {
  let homeReads = 0
  const deps = { knowledgeProvider: {}, prisma: {
    $queryRaw: async () => {
      homeReads++; return [{ home: null, ownerName: null, members: [], marker: null, documents: [], attachments: [] }]
    },
  } } as unknown as RouteDeps
  const read = { ...createAgentPageRead(deps, actor, agentId), accessible: async () => true,
    agentFacts: async () => ({ id: agentId, organizationId, systemManaged: false }),
  } as unknown as AgentPageRead
  const store = createAgentStoreDeps(deps, read.knowledgeViewer, read)
  const [documents, publishable] = await Promise.all([
    readAgentDocuments(deps, actor, agentId, read), store.canReadAgentDocumentsHome(actor, agentId),
  ])
  assert.deepEqual(documents, { space: null })
  assert.equal(publishable, true, 'absence preserves the standalone publication check')
  assert.equal(homeReads, 1)
})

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
