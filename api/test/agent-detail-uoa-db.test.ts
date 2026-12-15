import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import {
  createUoaAssuranceResolver, createUoaHumanAdmission, encryptWithKeyRing,
  prepareActorHumanAuthority, toEncryptionKeyRing, AgentAccessUnavailableError,
  resolveDisclosureViewer, viewerSatisfiesBasis, isAgentAccessibleToActor,
} from '@nessie/runtime'
import { createAgentRecord, listAgentsPage, listAgentConversationsForUser,
  loadConversationForUser, startAgentConversation } from '@nessie/team-admin'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { resolveKnowledgeSpaceTeamId } from '@nessie/db'
import { registerAgentDeleteRoutes } from '../src/routes/agent-delete.js'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const encryption = 'isolated-agent-detail-proof-test-key'
const privateKeyPem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  type: 'pkcs8', format: 'pem',
}).toString()

databaseTest('the UOA agent offered by the list opens with original custody and respects team and revocation', async t => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const user = await prisma.user.create({ data: { uoaSub: randomUUID(), email: null, displayName: null } })
  const credentialId = randomUUID()
  const app = Fastify()
  t.after(async () => {
    await app.close()
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaAssuranceCredential.deleteMany({ where: { id: credentialId } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  })
  const project = await prisma.project.create({ data: {
    organizationId: organization.id, name: 'Sales', visibility: 'protected',
  } })
  const team = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const otherTeam = await prisma.team.create({ data: {
    projectId: project.id, externalOrgId: organization.externalOrgId, externalTeamId: randomUUID(), name: null,
  } })
  const otherProject = await prisma.project.create({ data: {
    organizationId: organization.id, teamId: otherTeam.id, name: 'Other team project', visibility: 'public',
  } })
  const publicProject = await prisma.project.create({ data: {
    organizationId: organization.id, teamId: team.id, name: 'Public sales research', visibility: 'public',
  } })
  const identity = {
    subject: user.uoaSub!, organizationId: organization.externalOrgId!, teamId: team.externalTeamId!,
    tokenVersion: 4, assuranceCredentialId: credentialId,
  }
  const settings = {
    authBaseUrl: 'https://uoa.test', sourceDomain: 'nessie.test', configUrl: 'https://nessie.test/config',
    kid: 'test', clientSecret: 'fixture', privateKeyPem,
  }
  await prisma.uoaAssuranceCredential.create({ data: {
    id: credentialId, assuranceId: 'agent-detail-assurance', subject: identity.subject,
    organizationId: identity.organizationId, teamId: identity.teamId, tokenVersion: identity.tokenVersion,
    clientDomain: settings.sourceDomain, expiresAt: new Date(Date.now() + 600_000),
    ...encryptWithKeyRing(toEncryptionKeyRing(encryption), 'uoa.assurance', 'confidential-reference'),
  } })
  let organizationRole = 'admin'
  const uoaReadDeps = {
    settings, assuranceResolver: createUoaAssuranceResolver(prisma, encryption),
    resolveHost: async () => ['93.184.216.34'],
    fetchImpl: async (url: URL) => new Response(JSON.stringify(url.pathname === '/org/assurance/validate' ? {
      ok: true, active: true, assurance_id: 'agent-detail-assurance', method: 'sso', policy_generation: 1,
      expires_at: new Date(Date.now() + 600_000).toISOString(),
      recheck_by: new Date(Date.now() + 60_000).toISOString(),
    } : { org: {
      org_id: identity.organizationId, org_role: organizationRole, teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'member' },
    } }), { status: 200 }),
  }
  const admission = createUoaHumanAdmission(prisma, uoaReadDeps)
  const source = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'agent-detail', uoaIdentity: identity },
  })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  const originalActor = prepared.actorContext
  const space = await prisma.knowledgeSpace.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: null,
    name: 'Legacy project documents', createdBy: user.id,
  } })
  const progress = await createNativeKnowledgeProvider(prisma).createPage({
    organizationId: organization.id, projectId: project.id, spaceId: space.id,
    title: 'Research progress', kind: 'spreadsheet', authorType: 'user', authorId: user.id, createdBy: user.id,
  })
  // A legacy project space keeps its visibility fields; its owning team comes
  // from the project, which is what spreadsheet inference origins resolve.
  assert.equal(progress.teamId, null)
  assert.equal(await resolveKnowledgeSpaceTeamId(prisma, { organizationId: organization.id, spaceId: space.id }),
    team.id)
  const agent = await createAgentRecord(prisma, {
    name: 'The Sales Guy', role: 'researcher', organizationId: organization.id, teamId: team.id,
    ownerUserId: user.id, sourceActor: originalActor,
  })
  const foreignAgent = await prisma.agent.create({ data: {
    name: 'Other team', role: 'researcher', organizationId: organization.id, teamId: otherTeam.id,
    projectId: project.id,
  } })
  const systemAgent = await prisma.agent.create({ data: {
    name: 'Agent Designer', role: 'assistant', systemManaged: true,
    organizationId: organization.id, teamId: team.id, projectId: project.id,
  } })
  const home = await prisma.channel.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id,
    label: 'Private designer', type: 'dm', visibility: 'private',
    members: { create: { userId: user.id } }, agentBindings: { create: { agentId: systemAgent.id } },
  } })
  const homeThread = await prisma.thread.create({ data: {
    channelId: home.id, agentId: systemAgent.id, startedByUserId: user.id, title: 'Private research setup',
  } })
  const systemReader = { agentId: systemAgent.id, organizationId: organization.id,
    teamId: team.id, userId: user.id, uoaIdentity: identity }
  const listed = await listAgentsPage(prisma, {
    userId: user.id, organizationId: organization.id, teamId: team.id, includeUnbound: true,
    sourceActor: originalActor,
  }, 'shared')
  assert.equal(listed.data.some(row => row.id === agent.id), true)
  let actor = originalActor
  registerAgentIndexRoutes(app, {
    prisma, requireActorContext: () => actor,
  } as unknown as Parameters<typeof registerAgentIndexRoutes>[1])
  registerAgentDeleteRoutes(app, {
    prisma, uoaReadDeps, requireActorContext: () => actor, requireUserActor: () => true,
    realtimeHub: { publishWs: async () => undefined },
  } as unknown as Parameters<typeof registerAgentDeleteRoutes>[1])
  const removable = await prisma.agent.create({ data: {
    name: 'Extra coordinator', organizationId: organization.id, teamId: team.id, ownerUserId: user.id,
  } })
  const removableHome = await prisma.knowledgeSpace.create({ data: {
    organizationId: organization.id, projectId: project.id, teamId: team.id, ownerAgentId: removable.id,
    name: 'Coordinator documents', visibility: 'private', createdBy: user.id,
  } })
  await prisma.knowledgePage.create({ data: {
    organizationId: organization.id, projectId: project.id, spaceId: removableHome.id,
    title: 'Research', kind: 'folder', status: 'published', createdBy: user.id,
  } })
  const exported = await app.inject({ url: `/api/v1/agents/${removable.id}/deletion-documents` })
  assert.equal(exported.statusCode, 200, exported.body)
  assert.deepEqual(exported.json().data, [{ id: removableHome.id, name: removableHome.name, pageCount: 1 }])
  const remove = (id = removable.id) => app.inject({ method: 'DELETE', url: `/api/v1/agents/${id}?deleteDocuments=true` })
  const stale = await app.inject({ method: 'DELETE', url: `/api/v1/agents/${removable.id}` })
  assert.equal(stale.statusCode, 409, 'an older confirmation cannot silently delete document folders')
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: removable.id } })).deletedAt, null)
  const detail = await app.inject({ url: `/api/v1/agents/${agent.id}` })
  assert.equal(detail.statusCode, 200, detail.body)
  assert.equal(detail.json().data.id, agent.id)
  assert.equal(detail.json().data.name, 'The Sales Guy')
  assert.equal(await isAgentAccessibleToActor(prisma, originalActor, agent.id), true,
    'native binding and trigger tools consume the same original actor as the agent list')
  const conversations = await listAgentConversationsForUser(prisma, {
    agentId: agent.id, organizationId: organization.id, teamId: team.id, userId: user.id,
    sourceActor: originalActor, uoaIdentity: identity,
  })
  assert.deepEqual(conversations?.data, [], 'a visible unbound agent has an empty conversation list, not a UOA outage')
  assert.ok(await listAgentConversationsForUser(prisma, { ...systemReader, sourceActor: originalActor }),
    'the admitted person can open their own system-agent conversation list')
  assert.equal((await loadConversationForUser(prisma, {
    ...systemReader, sourceActor: originalActor, threadId: homeThread.id,
  }))?.id, homeThread.id)
  const refuseSystemConversation = async (sourceActor: typeof originalActor) => {
    assert.equal(await listAgentConversationsForUser(prisma, { ...systemReader, sourceActor }), null,
      'a retained product DM membership cannot replace live human admission')
    assert.equal(await loadConversationForUser(prisma, { ...systemReader, sourceActor, threadId: homeThread.id }), null,
      'the direct conversation read also withholds its title and run metadata')
    assert.deepEqual(await startAgentConversation(prisma, { ...systemReader,
      sourceActor, startedByUserId: user.id, channelId: home.id,
    }), { kind: 'agent_not_found' }, 'a known home DM cannot admit a new conversation without authority')
  }
  assert.equal(await listAgentConversationsForUser(prisma, {
    agentId: agent.id, organizationId: organization.id, teamId: otherTeam.id, userId: user.id,
    sourceActor: originalActor, uoaIdentity: identity,
  }), null, 'a conversation reader cannot borrow the receipt in another selected team')
  const basis = [project, otherProject, publicProject].map(row => ({ scopeType: 'project', scopeId: row.id }))
  const viewer = await resolveDisclosureViewer(prisma, organization.id, user.id, {
    sourceActor: originalActor, teamId: team.id, requiredScopes: basis,
  })
  assert.equal(await prisma.projectMember.count({ where: { projectId: project.id, userId: user.id } }), 0)
  assert.equal(viewerSatisfiesBasis([basis[0]!], viewer), true,
    'an administrator can read a reply based on an accessible project without joining it')
  assert.equal(viewerSatisfiesBasis([basis[1]!], viewer), false, 'another team remains outside the reader')
  organizationRole = 'member'
  const memberActor = await prepareActorHumanAuthority(admission, source, { fresh: true })
  assert.ok(memberActor.actorContext)
  const memberViewer = await resolveDisclosureViewer(prisma, organization.id, user.id, {
    sourceActor: memberActor.actorContext, teamId: team.id, requiredScopes: basis,
  })
  assert.equal(viewerSatisfiesBasis([basis[0]!], memberViewer), false, 'discovery cannot read protected content')
  assert.equal(viewerSatisfiesBasis([basis[2]!], memberViewer), true, 'public content does not require joining')
  assert.equal((await app.inject({ url: `/api/v1/agents/${foreignAgent.id}` })).statusCode, 404)
  assert.equal((await remove(foreignAgent.id)).statusCode, 404)
  assert.equal((await remove(systemAgent.id)).statusCode, 403)
  actor = JSON.parse(JSON.stringify(originalActor))
  assert.equal((await remove()).statusCode, 403, 'copied identity cannot delete an agent')
  assert.equal((await app.inject({ url: `/api/v1/agents/${removable.id}/deletion-documents` })).statusCode, 403)
  // Serializing an actor cannot recreate its admission receipt. Missing custody
  // is unavailable rather than a refusal, so no read answers from the copy.
  const unavailable = (error: unknown) => error instanceof AgentAccessUnavailableError
  await assert.rejects(listAgentConversationsForUser(prisma, { ...systemReader, sourceActor: actor }), unavailable)
  await assert.rejects(loadConversationForUser(prisma, { ...systemReader, sourceActor: actor,
    threadId: homeThread.id }), unavailable)
  await assert.rejects(startAgentConversation(prisma, { ...systemReader, sourceActor: actor,
    startedByUserId: user.id, channelId: home.id }), unavailable)
  await assert.rejects(isAgentAccessibleToActor(prisma, actor, agent.id), unavailable)
  await assert.rejects(listAgentConversationsForUser(prisma, {
    agentId: agent.id, organizationId: organization.id, teamId: team.id, userId: user.id,
    sourceActor: actor, uoaIdentity: identity,
  }), unavailable)
  assert.equal((await app.inject({ url: `/api/v1/agents/${agent.id}` })).statusCode, 404)
  actor = originalActor
  await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: new Date() } })
  assert.equal((await remove()).statusCode, 403, 'revoked custody cannot delete an agent')
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: removable.id } })).deletedAt, null)
  await refuseSystemConversation(originalActor)
  assert.equal((await app.inject({ url: `/api/v1/agents/${agent.id}` })).statusCode, 404)
  await prisma.uoaAssuranceCredential.update({ where: { id: credentialId }, data: { revokedAt: null } })
  const deleted = await remove()
  assert.equal(deleted.statusCode, 204, deleted.body)
  assert.ok((await prisma.agent.findUniqueOrThrow({ where: { id: removable.id } })).deletedAt)
  assert.equal((await prisma.agent.findUniqueOrThrow({ where: { id: removable.id } })).name, 'Retired Agent')
  assert.ok((await prisma.knowledgeSpace.findUniqueOrThrow({ where: { id: removableHome.id } })).deletedAt)
  const retired = await app.inject({ url: '/api/v1/agents/retired-identities' })
  assert.equal(retired.statusCode, 200, retired.body)
  assert.deepEqual(retired.json().data, [removable.id])
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})
