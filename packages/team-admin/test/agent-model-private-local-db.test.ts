import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema, LOCAL_INFERENCE_ENABLED_SETTING_KEY, MODEL_RESIDENCY_SETTING_KEY,
  type SetAgentModelFunding,
} from '@nessie/schemas'
import { assignAgentModelFunding } from '../src/agent-model-funding.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const digest = 'a'.repeat(64)
const modelName = 'strata-local:latest'
/** The deployment's model is Claude on Amazon Bedrock's EU service, which promises to process in the EU. */
const DEPLOYMENT_IN_THE_EU = { apiKey: '', baseUrl: '', modelName: 'claude-opus-5-5',
  provider: 'openai-compatible', serviceId: 'bedrock-eu' } as never

dbTest('each person runs their own copy of a built-in on a model on their own computer', async (t) => {
  const uoa = { domain: process.env.UOA_DOMAIN, config: process.env.UOA_CONFIG_URL }
  delete process.env.UOA_DOMAIN
  delete process.env.UOA_CONFIG_URL
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ data: [{
    id: 'glm-5.2', kind: 'service', endpoints: ['chat/completions'],
    service: { id: 'alibaba', name: 'Alibaba Cloud Model Studio' },
  }] }), { headers: { 'content-type': 'application/json' }, status: 200 }))
  const prisma = new PrismaClient()
  const org = await prisma.organization.create({ data: { name: `private-local-${randomUUID()}` } })
  const people = await Promise.all(['A', 'B'].map(async (label) => {
    const user = await prisma.user.create({ data: {
      email: `private-local-${randomUUID()}@test.local`, displayName: `Person ${label}`,
    } })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'member' } })
    return user
  }))
  const [a, b] = people as [typeof people[number], typeof people[number]]
  const project = await prisma.project.create({ data: { organizationId: org.id, name: 'Private local' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Private local team' } })
  // European Union only, where the deployment's region-locked model is offered as Medium, so a tier
  // choice needs no Ledger and no installation plan.
  await prisma.scopedSetting.create({ data: { organizationId: org.id, scope: 'organization',
    key: MODEL_RESIDENCY_SETTING_KEY, value: 'eu', updatedByUserId: a.id } })
  const assistant = await prisma.agent.create({ data: {
    organizationId: org.id, systemManaged: true, name: 'Personal Assistant',
  } })
  const ordinary = await prisma.agent.create({ data: {
    organizationId: org.id, ownerUserId: a.id, teamId: team.id, name: 'Ordinary',
  } })
  t.after(async () => {
    if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
    await prisma.modelSubscriptionAgentGrant.deleteMany({ where: { organizationId: org.id } })
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: org.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: org.id } })
    await prisma.scopedSetting.deleteMany({ where: { organizationId: org.id } })
    await prisma.agent.deleteMany({ where: { id: { in: [assistant.id, ordinary.id] } } })
    await prisma.organizationMember.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [a.id, b.id] } } })
    await prisma.$disconnect()
  })
  await prisma.scopedSetting.create({ data: {
    organizationId: org.id, scope: 'organization', key: LOCAL_INFERENCE_ENABLED_SETTING_KEY, value: true,
    updatedByUserId: a.id,
  } })
  const now = new Date()
  const hostOf = (custodianUserId: string) => prisma.localInferenceHost.create({ data: {
    organizationId: org.id, custodianUserId, transport: 'desktop', displayLabel: 'Laptop',
    publicKey: 'test-only-public-key', publicKeyFingerprint: randomUUID(),
    lastSeenAt: now, inventoryObservedAt: now, inventory: [{
      capabilities: ['text'], manifestDigest: digest, name: modelName, numCtxCap: 8192,
      remoteHost: null, remoteModel: null, reportedAt: now.toISOString(), sizeBytes: 1,
    }],
  } })
  const [hostA, hostB] = await Promise.all([hostOf(a.id), hostOf(b.id)])
  // The prepared, not yet active, state the prepare route leaves behind.
  const prepared = (agentId: string, editor: typeof a, hostId: string, scopeUserId: string, revision: Date) =>
    prisma.agentLocalInferenceBinding.create({ data: {
      organizationId: org.id, agentId, hostId, scopeUserId, modelName, manifestDigest: digest,
      capabilitySnapshot: { capabilities: ['text'] }, numCtx: 4096, agentEditRevision: revision,
      preparedEditorUserId: editor.id, preparedEditorTokenVersion: editor.tokenVersion,
      hostAuthorizationRevision: 1, hostConnectionEpoch: 1, policyVersion: 0,
      status: 'pending',
    } })
  const actor = (person: typeof a) => AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: person.id, roles: ['member'] },
    tenant: { organizationId: org.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
  })
  const choose = (person: typeof a, agentId: string, expectedVersion: string | null,
    selection: SetAgentModelFunding['selection']) =>
    assignAgentModelFunding(prisma, { actor: actor(person), agentId, expectedVersion, selection, teamId: team.id,
      config: DEPLOYMENT_IN_THE_EU })
  const local = (bindingId: string) => ({ provider: 'local/ollama', model: modelName, localInferenceBindingId: bindingId })
  const choiceOf = (person: typeof a) => prisma.modelSubscriptionAgentGrant.findUnique({ where: {
    organizationId_agentId_scopeUserId: { organizationId: org.id, agentId: assistant.id, scopeUserId: person.id },
  } })
  const statusOf = async (id: string) =>
    (await prisma.agentLocalInferenceBinding.findUniqueOrThrow({ where: { id } })).status

  const bindingA = await prepared(assistant.id, a, hostA.id, a.id, assistant.updatedAt)
  const bindingB = await prepared(assistant.id, b, hostB.id, b.id, assistant.updatedAt)
  // Somebody else's prepared binding is not this person's to activate.
  await assert.rejects(choose(a, assistant.id, null, local(bindingB.id)), { code: 'AGENT_MODEL_FUNDING_REFUSED' })
  // A binding on another person's computer cannot be one's own private choice.
  const foreignHost = await prepared(assistant.id, a, hostB.id, a.id, assistant.updatedAt)
  await assert.rejects(choose(a, assistant.id, null, local(foreignHost.id)), { code: 'AGENT_MODEL_FUNDING_REFUSED' })

  await choose(a, assistant.id, null, local(bindingA.id))
  await choose(b, assistant.id, null, local(bindingB.id))
  const [choiceA, choiceB] = await Promise.all([choiceOf(a), choiceOf(b)])
  assert.deepEqual([choiceA?.provider, choiceA?.model, choiceA?.localInferenceBindingId, choiceA?.subscriptionId],
    ['local/ollama', modelName, bindingA.id, null])
  assert.equal(choiceB?.localInferenceBindingId, bindingB.id)
  assert.deepEqual([await statusOf(bindingA.id), await statusOf(bindingB.id)], ['active', 'active'],
    'each person’s binding on the same built-in is active at once')
  const shared = await prisma.agent.findUniqueOrThrow({ where: { id: assistant.id } })
  assert.deepEqual([shared.provider, shared.model, shared.localInferenceBindingId], [null, null, null],
    'a private choice never edits the shared built-in')

  // Moving to a tier of the organisation's models ends only this person's local binding.
  await choose(a, assistant.id, choiceA!.version, { modelTier: 'medium' })
  assert.deepEqual([await statusOf(bindingA.id), await statusOf(bindingB.id)], ['revoked', 'active'])
  assert.deepEqual([(await choiceOf(a))?.localInferenceBindingId, (await choiceOf(a))?.modelTier], [null, 'medium'])
  // Returning to the shared model ends it too.
  await choose(b, assistant.id, choiceB!.version, null)
  assert.equal(await statusOf(bindingB.id), 'revoked')
  assert.equal(await choiceOf(b), null)

  const onOrdinary = await prepared(ordinary.id, a, hostA.id, '', ordinary.updatedAt)
  await assert.rejects(choose(a, ordinary.id, null, local(onOrdinary.id)), /Only a built-in agent/)
  await assert.rejects(prisma.modelSubscriptionAgentGrant.create({ data: {
    organizationId: org.id, agentId: ordinary.id, scopeUserId: '', supplierUserId: a.id,
    provider: 'local/ollama', model: modelName, localInferenceBindingId: onOrdinary.id,
  } }), /check constraint|local_private_check|ledger_private_check/i, 'an agent-wide grant never names a binding')
})
