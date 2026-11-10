import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { captureScheduledLaunchOrigin, captureBoardResearchAuthorization, recordTaskEvent } from '@nessie/team-admin'
import { AuthorizedActionContextSchema, type BoardResearchPolicy } from '@nessie/schemas'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'

assert.ok(process.env.DATABASE_URL, 'Serial board research requires a real DATABASE_URL; no skipped coverage.')
assert.match(new URL(process.env.DATABASE_URL).pathname, /serial_board_research/,
  'Use a dedicated serial_board_research database.')

/** Bound tenant with original encrypted UOA custody; no local membership/profile mirror. */
export const boardResearchFixture = async (t: TestContext, options: { separateBindingOwner?: boolean } = {}) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
  const person = await prisma.user.create({ data: { uoaSub: randomUUID(), displayName: null, email: null } })
  const bindingOwner = options.separateBindingOwner
    ? await prisma.user.create({ data: { uoaSub: randomUUID(), displayName: null, email: null } }) : person
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Serial research fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, externalOrgId: organization.externalOrgId,
    externalTeamId: randomUUID(), name: null } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId: organization.id,
    teamId: team.id, externalOrganizationId: organization.externalOrgId!, externalTeamId: team.externalTeamId!,
    users: bindingOwner.id === person.id ? [person] : [person, bindingOwner] })
  authority.setRole(person.id, 'admin')
  const familyId = randomUUID(), sessionId = randomUUID(), localTokenId = randomUUID()
  const beforeCleanup: Array<() => Promise<void>> = []
  t.after(async () => {
    for (const cleanup of beforeCleanup) await cleanup()
    await prisma.$executeRaw`DELETE FROM queue_jobs WHERE payload->>'organizationId' = ${organization.id}
      OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`
    await prisma.agentLocalInferenceBinding.deleteMany({ where: { organizationId: organization.id } })
    await prisma.localInferenceHost.deleteMany({ where: { organizationId: organization.id } })
    await prisma.executor.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.uoaSessionCredential.deleteMany({ where: { familyId } })
    await prisma.refreshToken.deleteMany({ where: { familyId } })
    await authority.cleanup()
    await prisma.user.delete({ where: { id: person.id } })
    if (bindingOwner.id !== person.id) await prisma.user.delete({ where: { id: bindingOwner.id } })
    await prisma.$disconnect()
  })
  const expiresAt = new Date(Date.now() + 600_000)
  const ownerIdentity = authority.identity(bindingOwner.id)
  await prisma.uoaAssuranceCredential.update({ where: { id: ownerIdentity.assuranceCredentialId }, data: { familyId } })
  await prisma.refreshToken.create({ data: { id: localTokenId, userId: bindingOwner.id, familyId, sessionId,
    providerId: 'uoa', providerType: 'oidc', tokenHash: `fixture-${localTokenId}`, expiresAt } })
  await prisma.uoaSessionCredential.create({ data: { familyId, userId: bindingOwner.id, providerId: 'uoa',
    ...ownerIdentity, configUrl: 'https://nessie.test/config', refreshTokenHash: `fixture-${localTokenId}`,
    refreshTokenCiphertext: 'fixture-sealed', refreshTokenIv: 'fixture-iv', refreshTokenAuthTag: 'fixture-tag',
    refreshTokenExpiresAt: expiresAt, lastLocalTokenId: localTokenId } })
  const actor = await authority.prepare(AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: person.id }, tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: randomUUID(), uoaIdentity: authority.identity(person.id) },
  }))
  const channel = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, label: 'Research', slug: randomUUID(), visibility: 'public' } })
  const agents = await prisma.agent.createManyAndReturn({ data: ['Researcher', 'Coordinator'].map(name => ({
    name, organizationId: organization.id, teamId: team.id,
    ownerUserId: name === 'Researcher' ? bindingOwner.id : person.id, visibility: 'team',
    toolPolicy: { ticket_read: true, ticket_move: true, ticket_research_ready: true },
  })) })
  const researcher = agents[0]!, coordinator = agents[1]!
  // Bounded active local-weights source; this is not installed/production host acceptance.
  const publicKey = generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const computer = bindingOwner.id !== person.id ? await prisma.executor.create({ data: {
    organizationId: organization.id, scopeKind: 'private', pairingOwnerUserId: bindingOwner.id,
    pairingTeamId: team.id, label: 'Shared fixture computer', status: 'online',
    teamAccess: { create: { teamId: team.id, everyone: true } },
  } }) : null
  const host = await prisma.localInferenceHost.create({ data: { organizationId: organization.id,
    custodianUserId: bindingOwner.id, executorId: computer?.id,
    displayLabel: 'Fixture local weights', transport: computer ? 'executor' : 'desktop',
    publicKey: computer ? null : publicKey,
    publicKeyFingerprint: computer ? null : createHash('sha256').update(publicKey).digest('hex') } })
  const binding = await prisma.agentLocalInferenceBinding.create({ data: { organizationId: organization.id,
    agentId: researcher.id, hostId: host.id, modelName: 'fixture:local', manifestDigest: 'a'.repeat(64),
    capabilitySnapshot: { supportsTools: true }, numCtx: 8192, agentEditRevision: researcher.updatedAt,
    policyVersion: 0, status: 'active', preparedEditorUserId: bindingOwner.id,
    preparedEditorUoaIdentity: ownerIdentity, preparedEditorUoaSubject: bindingOwner.uoaSub,
    preparedEditorUoaTokenVersion: 3 } })
  const bindingId = binding.id
  await prisma.agent.update({ where: { id: researcher.id }, data: { localInferenceBindingId: bindingId,
    provider: 'local/ollama', model: 'fixture:local' } })
  await prisma.agentBinding.createMany({ data: agents.map(agent => ({ agentId: agent.id, channelId: channel.id })) })
  const board = await prisma.board.create({ data: { organizationId: organization.id, projectId: project.id,
    name: 'Companies', isDefault: true, position: 0 } })
  const columns = await prisma.boardColumn.createManyAndReturn({ data: [
    { name: 'Research', category: 'in_progress' }, { name: 'Review', category: 'review' }, { name: 'Done', category: 'done' },
  ].map((column, position) => ({ ...column, organizationId: organization.id, boardId: board.id, position })) })
  const pickup = columns[0]!, review = columns[1]!
  const captured = captureScheduledLaunchOrigin({ actorContext: actor, ledgerSigningConfigured: false })
  assert.equal(captured.kind, 'captured')
  if (captured.kind !== 'captured') throw new Error('Original source was not captured')
  const config = { boardId: board.id, pickup: { columnIds: [pickup.id], assignOnPickup: true },
    endOn: [{ category: 'done' }], follow: { includeSourceEvents: false }, onAssignment: true, typeIds: [],
    instructions: { general: 'Research one company; save sources and dossier, complete the research Checklist, then hand over.' },
    authorUserId: person.id, authorizerOrigin: captured.launchOrigin }
  const receiving = await prisma.agentTrigger.create({ data: { agentId: coordinator.id, type: 'ticket_changed',
    scopeBoardId: board.id, scopeProjectId: project.id, targetChannelId: channel.id,
    config: { ...config, pickup: { columnIds: [review.id], assignOnPickup: true } } } })
  const trigger = await prisma.agentTrigger.create({ data: { agentId: researcher.id, type: 'ticket_changed',
    scopeBoardId: board.id, scopeProjectId: project.id, targetChannelId: channel.id, config } })
  const catalog = await prisma.mcpCatalogEntry.findFirstOrThrow({ where: { name: 'deep-crm',
    visibility: 'public', integratedProducts: { some: { slug: 'deep-crm' } } } })
  const instance = await prisma.mcpServerInstance.create({ data: { organizationId: organization.id,
    catalogEntryId: catalog.id, scopeType: 'team', scopeId: team.id, installedBy: person.id,
    transportConfig: { transport: 'http', url: 'https://crm.example.test/mcp' } } })
  const tools = await prisma.toolRegistryEntry.createManyAndReturn({ data: ['read', 'write'].map(kind => ({
    organizationId: organization.id, scopeKey: `mcp:${organization.id}:${team.id}`, toolId: `mcp:${instance.id}:${kind}`,
    label: kind, overview: `Fixture ${kind}`, description: `Fixture ${kind}`, handlerKind: 'mcp', enabled: true, status: 'active',
    mcpInstanceId: instance.id, inputSchema: { type: 'object' },
    metadata: { mcpToolDescriptorAnnotations: { readOnlyHint: kind === 'read' } },
    transportConfig: { transport: 'http', url: 'https://crm.example.test/mcp' },
  })) })
  const policy: BoardResearchPolicy = { coordinatorAgentId: coordinator.id, readyTriggerId: receiving.id,
    readyColumnId: review.id, crmRegistryEntryIds: tools.map(tool => tool.id),
    crmReadRegistryEntryIds: [tools[0]!.id], localOnly: true, dossierIndexing: 'none' }
  const authorization = await prisma.$transaction(tx => captureBoardResearchAuthorization(tx, {
    actor, organizationId: organization.id, projectId: project.id, boardId: board.id,
    researcherAgentId: researcher.id, policy, ruleConfig: { ...config, boardResearch: policy }, targetChannelId: channel.id,
  }))
  await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { config: {
    ...config, boardResearch: policy, boardResearchAuthorization: authorization,
  } as unknown as Prisma.InputJsonValue } })
  const coordinatorThread = await prisma.thread.create({ data: { channelId: channel.id } })
  const company = async (title: string, originAgentId = coordinator.id) => {
    const run = await prisma.run.create({ data: { agentId: coordinator.id, threadId: coordinatorThread.id,
      status: 'completed', finishedAt: new Date() } })
    const task = await prisma.task.create({ data: { organizationId: organization.id, projectId: project.id,
      boardId: board.id, title, status: 'in_progress' } })
    await prisma.taskBoardPlacement.create({ data: { taskId: task.id, boardId: board.id, columnId: pickup.id } })
    await prisma.$transaction(tx => recordTaskEvent(tx, { taskId: task.id, eventType: 'created',
      scope: { organizationId: organization.id, projectId: project.id }, payload: { by: `agent:${originAgentId}`,
        origin: { kind: 'agent', agentId: originAgentId, runId: run.id }, boardId: board.id, columnId: pickup.id } }))
    return task
  }
  const running = async () => {
    const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: trigger.id, status: 'active' } })
    const run = await prisma.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    const token = randomUUID()
    await prisma.run.update({ where: { id: run.id }, data: { status: 'running', executorToken: token,
      localInferenceBindingId: bindingId, localInferenceBindingRevision: binding.revision,
      localInferenceHostId: host.id, localInferenceHostEpoch: host.connectionEpoch,
      localInferenceModelDigest: binding.manifestDigest } })
    const actorContext = AuthorizedActionContextSchema.parse({ actor: { actorType: 'agent', actorId: researcher.id },
      tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID(),
        purpose: 'ticket.work', ticketWorkId: work.id, threadId: work.threadId, authorizerOrigin: captured.launchOrigin } })
    const context = { prisma, agentId: researcher.id, agentKind: 'shared', actorContext, channel: { ...channel,
      owningTeamId: team.id }, run: { ...run, originatingUserId: null }, humanAuthorityAdmission: authority.admission,
      consumedSources: createConsumedSourceSink(), realtimeTransport: { publishWs: async () => undefined,
        publishDocumentEphemeral: async () => undefined } } as unknown as BuiltinToolRuntimeContext
    return { work, run, token, actorContext, context }
  }
  return { prisma, organization, project, person, team, channel, researcher, coordinator, board, pickup, review,
    trigger, receiving, policy, authorization, authority, actor, tools, config, company, running,
    binding, bindingOwner, host, beforeCleanup, familyId }
}
