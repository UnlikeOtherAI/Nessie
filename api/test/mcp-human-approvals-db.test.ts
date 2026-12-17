import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import { APPROVAL_ACTIONS, AuthorizedActionContextSchema, parseProjectId } from '@nessie/schemas'
import { createUoaHumanAdmission, isAgentAccessibleToActor } from '@nessie/runtime'
import { PrismaClient, type AgentAccessScope } from '@prisma/client'
import { readCanonicalAgentCore } from '@nessie/knowledge'
import { stableStringify } from '@nessie/db'
import { McpScopeError } from '../src/mcp/scopes.js'
import { approvalTools } from '../src/mcp/tools/approvals.js'
import { requestMcpDocumentPublication } from '../src/mcp/tools/document-publish.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
import { createKnowledgeAccess } from '../src/routes/knowledge-base-access.js'
import type { RouteDeps } from '../src/routes/types.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { reconcileAgentCoreForPerson } from '../src/services/agent-core-reconcile.js'
import { readMcpAccessPolicy } from '../src/services/mcp-agent/access-inheritance.js'
import { checkPolicy } from '../src/services/policy.js'
import { requestedScopesOf } from '../src/services/mcp-agent/authorization-code.js'
import { createCanonicalUoaAuthorityFixture } from './fixtures/canonical-uoa-authority.js'
import { draftFixture, waitForBlockedWriter } from './agent-core-fixture.js'
import { publicationDeliveryFixture } from './mcp-publish-approval-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const scopes: AgentAccessScope[] = ['approvals_read', 'approvals_write', 'agents_write']
const call = (name: string, context: McpToolContext, args: Record<string, unknown> = {}) =>
  approvalTools().find(tool => tool.name === name)!.run(context, args)
const list = (context: McpToolContext, includeRecentlyDecided = false) =>
  call('nessie_approvals_list', context, { includeRecentlyDecided }) as Promise<{
    approvals: Array<{ id: string; status: string; action: string }>
  }>
const get = (context: McpToolContext, approvalId: string) => call('nessie_approval_get', context, { approvalId })
const decide = (context: McpToolContext, approvalId: string, decision = 'approve', expectedVersionId?: string) =>
  call('nessie_approval_decide', context, { approvalId, decision, expectedVersionId })

const paired = async (prisma: PrismaClient, human: McpToolContext['actorContext'], granted = scopes) => {
  const { organizationId, projectId, teamId } = human.tenant
  const userId = human.actor.actorId
  assert.ok(projectId && teamId)
  if (!human.actionContext.uoaIdentity) await prisma.projectMember.upsert({
    where: { projectId_userId: { projectId, userId } }, create: { projectId, userId }, update: {},
  })
  const { tokenVersion } = await prisma.user.findUniqueOrThrow({
    where: { id: userId }, select: { tokenVersion: true },
  })
  const credential = await prisma.agentAccessCredential.create({ data: {
    organizationId, teamId, projectId, userId, scopes: granted, tokenVersion,
    uoaIdentity: human.actionContext.uoaIdentity,
    expiresAt: new Date(Date.now() + 60_000), label: 'Approval tests', tokenHash: randomUUID(), tokenPrefix: 'nag1_test',
  } })
  return {
    scopes: granted, prisma, humanAuthority: createUoaHumanAdmission(prisma),
    actorContext: AuthorizedActionContextSchema.parse({ ...human,
      actionContext: { ...human.actionContext, agentCredentialId: credential.id, requestId: randomUUID() } }),
  }
}

const publication = async (t: TestContext) => {
  const f = await publicationDeliveryFixture(t)
  const context = { ...f.requester, ...await paired(f.prisma, f.resolver) }
  return { ...f, context }
}

test('approval scopes must be named in OAuth', () => {
  assert.ok(!requestedScopesOf(undefined).some(scope => scopes.slice(0, 2).includes(scope)))
  assert.deepEqual(requestedScopesOf('approvals_read approvals_write'), ['approvals_read', 'approvals_write'])
})

dbTest('a human can inspect, decline and publish the pinned draft', async t => {
  const f = await publication(t)
  const { context, prisma } = f
  const declined = await f.ask()
  const version = f.page.latestVersion!
  assert.ok((await list(context)).approvals.some(row => row.id === declined && row.action === 'knowledge.page.publish'))
  const detail = await get(context, declined) as { approval: { requesterId: string; context: { versionId: string } } }
  assert.equal(detail.approval.requesterId, f.s.credentialId)
  assert.equal(detail.approval.context.versionId, version.id)
  assert.equal((await decide(context, declined, 'decline', version.id) as { approval: { status: string } }).approval.status, 'rejected')
  assert.equal((await f.read()).publishedVersionId, null)
  assert.ok((await list(context, true)).approvals.some(row => row.id === declined && row.status === 'rejected'))
  const approved = await f.ask()
  const result = await decide(context, approved, 'approve', version.id)
  assert.equal((result as { approval?: { documentPublicationOutcome: string } }).approval?.documentPublicationOutcome,
    'published', JSON.stringify(result))
  assert.equal((await f.read()).publishedVersionId, version.id)
  const log = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: approved, action: 'approval.approved' } })
  assert.ok(log.entryHash)
  assert.equal(log.actorId, f.s.userId)
  assert.deepEqual({ ...log.metadata as object }, {
    action: APPROVAL_ACTIONS.knowledgePagePublishV2, actorUserId: f.s.userId, argsHash: null,
    agentCredentialId: context.actorContext.actionContext.agentCredentialId,
    contextHash: (log.metadata as { contextHash: string }).contextHash,
    resolution: 'approved', versionId: version.id,
    versionHash: (log.metadata as { versionHash: string }).versionHash, via: 'mcp_agent_credential',
  })
  const versionHash = (log.metadata as { versionHash: string }).versionHash
  assert.match(versionHash, /^[a-f0-9]{64}$/)
  const declineLog = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: declined, action: 'approval.rejected' } })
  const decline = declineLog.metadata as { actorUserId: string; agentCredentialId: string; versionHash: string }
  assert.ok(declineLog.entryHash)
  assert.deepEqual([declineLog.actorId, decline.actorUserId, decline.agentCredentialId, decline.versionHash],
    [f.s.userId, f.s.userId, context.actorContext.actionContext.agentCredentialId, versionHash])
})

dbTest('scopes, selected team, non-human actor and eligibility are enforced', async t => {
  const f = await publication(t)
  const { prisma, context } = f
  const approvalId = await f.ask()
  const missing = { ...context, scopes: [] }
  await assert.rejects(list(missing), McpScopeError)
  await assert.rejects(get(missing, approvalId), McpScopeError)
  const readOnly = { ...context, ...await paired(prisma, f.resolver, ['approvals_read']) }
  assert.ok((await list(readOnly)).approvals.some(row => row.id === approvalId))
  await assert.rejects(decide(readOnly, approvalId), McpScopeError)
  await prisma.user.update({ where: { id: f.s.userId }, data: { mcpAccessInheritanceEnabled: true } })
  const credential = await prisma.agentAccessCredential.findUniqueOrThrow({
    where: { id: readOnly.actorContext.actionContext.agentCredentialId },
  })
  assert.ok(!(await readMcpAccessPolicy(prisma, credential)).scopes.includes('approvals_write'))

  const worker = { ...context, actorContext: { ...context.actorContext,
    actor: { ...context.actorContext.actor, actorType: 'agent' as const } } }
  assert.equal((await decide(worker, approvalId) as { status: number }).status, 403)
  const otherProject = await prisma.project.create({ data: { name: 'Other', organizationId: f.s.organizationId } })
  const other = await prisma.team.create({ data: { name: 'Other', projectId: otherProject.id } })
  await prisma.approvalRequest.update({ where: { id: approvalId }, data: { teamId: other.id } })
  assert.equal((await get(context, approvalId) as { status: number }).status, 404)
  assert.equal((await decide(context, approvalId) as { status: number }).status, 404)
  assert.ok(!(await list(context)).approvals.some(row => row.id === approvalId))

  await prisma.approvalRequest.update({ where: { id: approvalId },
    data: { teamId: f.resolver.tenant.teamId, requesterId: f.s.userId } })
  assert.equal((await decide(context, approvalId) as { code: string }).code, 'SELF_APPROVAL')
  assert.ok(!(await list(context)).approvals.some(row => row.id === approvalId))
  await prisma.organizationMember.update({ where: { organizationId_userId: {
    organizationId: f.s.organizationId, userId: f.s.userId,
  } }, data: { role: 'member' } })
  await prisma.approvalRequest.update({ where: { id: approvalId },
    data: { requesterId: f.s.credentialId, requiredApproverRole: 'admin' } })
  assert.equal((await decide(context, approvalId) as { code: string }).code, 'ROLE_REQUIRED')
  assert.ok(!(await list(context)).approvals.some(row => row.id === approvalId))
})


dbTest('the MCP transport refuses absent read and write scopes with HTTP 403', async t => {
  const { prisma, context, ask, resolver } = await publication(t)
  const approvalId = await ask()
  const readOnly = await paired(prisma, resolver, ['approvals_read'])
  const credential = await prisma.agentAccessCredential.findUniqueOrThrow({
    where: { id: readOnly.actorContext.actionContext.agentCredentialId },
  })
  let granted: AgentAccessScope[] = []
  let actor = readOnly.actorContext
  const app = Fastify()
  t.after(() => app.close())
  app.addHook('preHandler', async request => {
    request.actorContext = actor
    request.agentCredential = { ...credential, scopes: granted }
  })
  registerMcpEndpointRoutes(app, { prisma, config: { mode: 'local',
    api: { publicUrl: 'http://localhost', mcpAliasOrigins: [] } },
  } as RouteDeps)
  const message = (name: string, args: Record<string, unknown> = {}, id = 1) =>
    ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })
  const invoke = (name: string, args?: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/mcp', payload: message(name, args) })
  assert.equal((await invoke('nessie_approvals_list')).statusCode, 403)
  assert.equal((await invoke('nessie_approval_get', { approvalId })).statusCode, 403)
  granted = ['approvals_read']
  const refused = await invoke('nessie_tool_run_write', { name: 'nessie_approval_decide',
    arguments: { approvalId, decision: 'approve' } })
  assert.equal(refused.statusCode, 403, refused.body)
  const batch = await app.inject({ method: 'POST', url: '/mcp', payload: [
    message('nessie_approvals_list'), message('nessie_approval_decide', { approvalId, decision: 'approve' }, 2),
  ] })
  assert.equal(batch.statusCode, 403, batch.body)
  granted = ['approvals_read', 'approvals_write']
  actor = { ...actor, actor: { ...actor.actor, actorType: 'agent' } }
  const worker = await invoke('nessie_approval_decide', { approvalId, decision: 'approve' })
  assert.equal(worker.statusCode, 403, worker.body)
  assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })).status, 'pending')
  assert.equal((await list(context)).approvals[0]?.id, approvalId)
})

dbTest('publication conflicts on a stale draft or an explicit publication deny', async t => {
  const f = await publication(t)
  const id = await f.ask()
  assert.equal((await decide(f.context, id, 'approve', randomUUID()) as { status: number }).status, 409)
  await f.provider.updatePage(f.page.id, { ...f.author, body: 'A different revision' })
  assert.equal((await decide(f.context, id) as { code: string }).code, 'APPROVAL_VERSION_CONFLICT')
  const fresh = await f.ask()
  await f.prisma.policyRule.create({ data: { organizationId: f.s.organizationId, scope: 'organization',
    scopeId: f.s.organizationId, resourceType: 'knowledge_page', action: 'approve', effect: 'deny', createdBy: f.s.userId,
    bindings: { create: { actorType: 'user', actorId: f.s.userId } } } })
  assert.equal((await decide(f.context, fresh) as { status: number }).status, 403)
  assert.equal((await f.read()).publishedVersionId, null)
})

dbTest('revocation while a decision waits for the approval lock wins', async t => {
  const { prisma, context, ask } = await publication(t)
  const id = await ask()
  let pending: ReturnType<typeof decide> | undefined
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${id}::uuid FOR UPDATE`
    pending = decide(context, id, 'decline')
    await waitForBlockedWriter(tx)
    await tx.agentAccessCredential.update({
      where: { id: context.actorContext.actionContext.agentCredentialId }, data: { revokedAt: new Date() },
    })
  })
  assert.equal((await pending as { code: string }).code, 'APPROVAL_AUTHORITY_DENIED')
  assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status, 'pending')
  assert.equal(await prisma.auditLog.count({ where: { resourceId: id, action: 'approval.rejected' } }), 0)
})

dbTest('general approval uses the same decision and chained audit receipt', async t => {
  const { prisma, context, s } = await publication(t)
  for (const decision of ['approve', 'decline']) {
    const row = await prisma.approvalRequest.create({ data: {
      organizationId: s.organizationId, teamId: context.actorContext.tenant.teamId, projectId: s.projectId,
      action: APPROVAL_ACTIONS.agentTodoTemplatePublish, reason: 'Review the new checklist',
      agentAccessCredentialId: s.credentialId, requiredApproverUserId: s.userId, requesterId: s.credentialId,
      expiresAt: new Date(Date.now() + 60_000), continuationToken: randomUUID(),
      argsHash: 'reviewed-checklist-hash', context: { templateId: randomUUID(), version: 1 },
    } })
    assert.ok((await list(context)).approvals.some(item => item.id === row.id))
    const result = await decide(context, row.id, decision) as { approval?: { status: string } }
    assert.equal(result.approval?.status, decision === 'approve' ? 'approved' : 'rejected', JSON.stringify(result))
    const log = await prisma.auditLog.findFirstOrThrow({ where: { resourceId: row.id, resourceType: 'approval',
      action: decision === 'approve' ? 'approval.approved' : 'approval.rejected' } })
    const metadata = log.metadata as {
      argsHash: string; contextHash: string; actorUserId: string; agentCredentialId: string
    }
    const reviewedContextHash = createHash('sha256').update(stableStringify(row.context)).digest('hex')
    assert.ok(log.entryHash)
    assert.equal(log.actorId, s.userId)
    assert.equal(metadata.actorUserId, s.userId)
    assert.equal(metadata.agentCredentialId, context.actorContext.actionContext.agentCredentialId)
    assert.equal(metadata.argsHash, 'reviewed-checklist-hash')
    assert.equal(metadata.contextHash, reviewedContextHash)
  }
})

const coreApprovalContext = async (t: TestContext, granted = scopes) => {
  const f = await draftFixture(t, true)
  const human = { ...f.actor, tenant: { ...f.actor.tenant, projectId: parseProjectId(f.project.id) } }
  const deps = { prisma: f.prisma, fileService: f.files, knowledgeProvider: f.provider,
    isAgentAccessibleToActor: (actor: typeof f.actor, id: string) => isAgentAccessibleToActor(f.prisma, actor, id),
  } as unknown as RouteDeps
  const context: McpToolContext = {
    ...await paired(f.prisma, human, granted),
    knowledge: createKnowledgeAccess(deps),
    checkPolicy,
    encryptionKeyRing: 'mcp-approval-test-key',
    getTask: async () => null, isProjectAccessibleToActor: async () => true, spreadsheet: null,
    approvalRuntime: { announce: async () => {},
      reconcile: (actor, id, body, paired) => reconcileAgentCoreForPerson(deps, actor, id, body, paired) },
  }
  return { ...f, context }
}

for (const action of ['use_draft', 'keep_published', 'decide_approve', 'decide_decline'] as const) {
  dbTest(`a paired editor can resolve an instruction draft with ${action}`, async t => {
    const f = await coreApprovalContext(t, action.startsWith('decide_') ? ['approvals_read', 'approvals_write'] : scopes)
    const { context } = f
    const found = (await list(context)).approvals.find(row => row.id === f.draft.id)
    assert.equal(found?.status, 'draft_pending')
    const detail = await get(context, f.draft.id) as { approval: { draft: { summary: string } } }
    assert.equal(detail.approval.draft.summary, 'Draft words')
    const reconcile = (choice: string, expectedLatestVersionId = f.draft.id) =>
      call('nessie_agent_core_reconcile', context, { ...f.body, agentId: f.agent.id, action: choice, expectedLatestVersionId })
    if (action.startsWith('decide_')) {
      await assert.rejects(reconcile('use_draft'), McpScopeError)
      assert.equal((await decide(context, f.draft.id, 'approve', randomUUID()) as { code: string }).code,
        'AGENT_CORE_STALE')
    } else {
      assert.equal((await reconcile('use_draft', randomUUID()) as { code: string }).code, 'AGENT_CORE_STALE')
    }
    const result = action.startsWith('decide_')
      ? await decide(context, f.draft.id, action === 'decide_approve' ? 'approve' : 'decline')
      : await reconcile(action)
    assert.equal((result as { status: string }).status, 'reconciled', JSON.stringify(result))
    assert.equal((await readCanonicalAgentCore(f.prisma, f.files, f.input))?.speakingStyle,
      action === 'use_draft' || action === 'decide_approve' ? 'Draft words' : '')
    const log = await f.prisma.auditLog.findFirstOrThrow({ where: { resourceId: f.style.pageId,
      metadata: { path: ['agentCredentialId'], equals: context.actorContext.actionContext.agentCredentialId! } } })
    assert.ok(log.entryHash)
    assert.equal(log.actorId, f.owner.id)
    assert.equal((log.metadata as { reviewedDraftHash: string }).reviewedDraftHash,
      (await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: f.draft.id } })).sourceContentHash)
  })
}


dbTest('private approval visibility uses the current UOA role and the claim consumes its receipt', async t => {
  const authorityDb = new PrismaClient()
  t.after(() => authorityDb.$disconnect())
  const person = { id: randomUUID(), name: 'Approval reviewer', role: 'owner' as 'owner' | 'member' }
  const externalOrgId = randomUUID()
  const externalTeamId = randomUUID()
  const authority = await createCanonicalUoaAuthorityFixture(authorityDb,
    { externalOrgId, teams: [{ externalTeamId, name: 'Review' }] }, [person])
  t.after(authority.close)
  const f = await publicationDeliveryFixture(t, authority.identityFor(person.id, externalTeamId))
  const { prisma, s, resolver } = f
  const context = { ...f.requester, ...await paired(prisma, resolver), humanAuthority: authority.humanAuthority }
  const channel = await prisma.channel.create({ data: { organizationId: s.organizationId,
    projectId: s.projectId, teamId: resolver.tenant.teamId!, visibility: 'private', label: 'Private', slug: randomUUID() } })
  const approval = await prisma.approvalRequest.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, teamId: resolver.tenant.teamId!, channelId: channel.id,
    agentAccessCredentialId: s.credentialId,
    action: APPROVAL_ACTIONS.agentTodoTemplatePublish, requesterId: s.credentialId, reason: 'Private checklist',
    expiresAt: new Date(Date.now() + 60_000), continuationToken: randomUUID(),
  } })
  assert.ok((await list(context)).approvals.some(row => row.id === approval.id))
  person.role = 'member'
  assert.ok(!(await list(context)).approvals.some(row => row.id === approval.id))
  assert.equal((await get(context, approval.id) as { status: number }).status, 404)
  assert.equal((await decide(context, approval.id) as { status: number }).status, 404)
  assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')

  person.role = 'owner'
  let consumedUnderLock = 0
  const consume = authority.humanAuthority.consume
  authority.humanAuthority.consume = async (db, scope, receipt) => {
    if (!('$transaction' in db)) consumedUnderLock++
    return consume(db, scope, receipt)
  }
  const result = await decide(context, approval.id, 'decline') as { approval?: { status: string } }
  assert.equal(result.approval?.status, 'rejected', JSON.stringify(result))
  assert.ok(consumedUnderLock > 0, 'the decision consumes the current UOA receipt inside its transaction')
})

dbTest('only a committed expiry is announced, once and without a successful approval receipt', async t => {
  const f = await publication(t)
  const notices: string[] = []
  const context: McpToolContext = { ...f.context, approvalRuntime: {
    announce: async (_actor, { id }, resolution) => {
      assert.equal(resolution, 'expired')
      assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status, 'expired')
      notices.push(id)
    },
    reconcile: async () => null,
  } }
  const legacy = await f.ask()
  await f.prisma.approvalRequest.update({
    where: { id: legacy }, data: { action: APPROVAL_ACTIONS.knowledgePagePublish },
  })
  const expired = await f.ask()
  await f.prisma.approvalRequest.update({ where: { id: expired }, data: { expiresAt: new Date(0) } })
  for (const [id, status, code] of [[legacy, 409, 'DOCUMENT_REVIEW_REQUIRED'], [legacy, 409, 'ALREADY_RESOLVED'],
    [expired, 410, 'EXPIRED']] as const) {
    const result = await decide(context, id) as { status: number; code: string }
    assert.deepEqual([result.status, result.code], [status, code])
    assert.equal(await f.prisma.auditLog.count({ where: { resourceId: id, action: 'approval.approved' } }), 0)
  }
  await f.prisma.approvalRequest.update({
    where: { id: expired }, data: { expiresAt: new Date(Date.now() + 60_000), context: {} },
  })
  assert.equal((await decide(context, expired) as { code: string }).code, 'DOCUMENT_REVIEW_REQUIRED')
  assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: expired } })).status, 'pending')
  assert.deepEqual(notices, [legacy])
})

dbTest('paired readers cannot see the advertising handoff, even as its named approver', async t => {
  const f = await publication(t)
  const context = { ...f.context, ...await paired(f.prisma, f.resolver, ['approvals_read']) }
  const approval = await f.prisma.approvalRequest.create({ data: {
    organizationId: f.s.organizationId, teamId: f.resolver.tenant.teamId!, projectId: f.s.projectId,
    agentAccessCredentialId: f.s.credentialId,
    action: APPROVAL_ACTIONS.toolInvoke, toolName: 'adgoes_upload', requesterId: f.s.credentialId,
    requiredApproverUserId: f.s.userId, resolverId: f.s.userId, status: 'approved', resolvedAt: new Date(),
    expiresAt: new Date(Date.now() + 60_000), continuationToken: randomUUID(), reason: 'Advertising handoff',
    context: { advertisingHandoffOwner: f.s.userId, advertisingUploadReady: true,
      advertisingAuthorizationUrl: 'https://advertising.example.test/one-time-reference' },
  } })
  const result = await get(context, approval.id) as { approval: { context: Record<string, unknown> } }
  assert.ok(result.approval.context)
  assert.equal('advertisingAuthorizationUrl' in result.approval.context, false)
  assert.equal('advertisingUploadReady' in result.approval.context, false)
})

dbTest('core draft disclosure uses its project and agent policies', async t => {
  const f = await coreApprovalContext(t)
  const id = f.draft.id
  assert.ok((await list(f.context)).approvals.some(row => row.id === id))
  const rule = (resourceType: 'approval' | 'knowledge_page', action: 'read' | 'resolve') =>
    f.prisma.policyRule.create({ data: { organizationId: f.org.id,
      scope: resourceType === 'approval' ? 'project' : 'agent',
      scopeId: resourceType === 'approval' ? f.project.id : f.agent.id,
      resourceType, action, effect: 'deny', priority: 1000, createdBy: f.owner.id,
      bindings: { create: { actorType: 'user', actorId: f.owner.id } } } })
  const resolveDeny = await rule('approval', 'resolve')
  const readable = await get(f.context, id) as { approval: { canDecide: boolean } }
  assert.equal(readable.approval.canDecide, false)
  assert.equal((await decide(f.context, id) as { status: number }).status, 403)
  await f.prisma.policyRule.delete({ where: { id: resolveDeny.id } })
  for (const resourceType of ['approval', 'knowledge_page'] as const) {
    const deny = await rule(resourceType, 'read')
    assert.equal((await get(f.context, id) as { status: number }).status, 404)
    assert.ok(!(await list(f.context)).approvals.some(row => row.id === id))
    await f.prisma.policyRule.delete({ where: { id: deny.id } })
  }
})


dbTest('two file approvals bind their distinct stored bytes in both audit receipts', async t => {
  const f = await publication(t)
  const blobs = new Map<string, Buffer>()
  const fileService = { openStream: async (id: string, organizationId: string) => {
    const attachment = await f.prisma.attachment.findFirst({ where: { id, organizationId } })
    const bytes = attachment && blobs.get(attachment.storageKey)
    return bytes && attachment ? { attachment, stream: Readable.from([bytes]) } : null
  } } as RouteDeps['fileService']
  const context = { ...f.context, fileService }
  const hashes = []
  for (const text of ['First PDF', 'Second PDF']) {
    const bytes = Buffer.from('%PDF-1.4\n' + text + '\n%%EOF')
    const storageKey = randomUUID()
    blobs.set(storageKey, bytes)
    const attachment = await f.prisma.attachment.create({ data: {
      organizationId: f.s.organizationId, uploaderId: f.s.userId, storageKey,
      kind: 'document', mime: 'application/pdf', filename: 'draft.pdf', sizeBytes: bytes.length,
    } })
    const doc = await f.provider.createPage({ ...f.author, kind: 'file', attachmentId: attachment.id,
      title: text, spaceId: f.s.spaceId, createdBy: f.s.userId })
    const version = doc.latestVersion!
    const asked = await requestMcpDocumentPublication(f.requester, doc.id)
    assert.ok('approvalId' in asked && asked.approvalId, JSON.stringify(asked))
    const result = await decide(context, asked.approvalId) as { approval?: { documentPublicationOutcome: string } }
    assert.equal(result.approval?.documentPublicationOutcome, 'published', JSON.stringify(result))
    const expectedHash = createHash('sha256').update(bytes).digest('hex')
    hashes.push(expectedHash)
    const decision = await f.prisma.auditLog.findFirstOrThrow({
      where: { resourceId: asked.approvalId, action: 'approval.approved' },
    })
    const delivery = await f.prisma.auditLog.findFirstOrThrow({
      where: { resourceId: doc.id, action: 'kb.page.published' },
    })
    assert.equal((decision.metadata as { versionHash: string }).versionHash, expectedHash)
    assert.equal((delivery.metadata as { publishedVersionHash: string }).publishedVersionHash, expectedHash)
    assert.equal((delivery.metadata as { publishedVersionId: string }).publishedVersionId, version.id)
  }
  assert.equal(new Set(hashes).size, 2)
})

dbTest('a missing publication version can be declined with no content hash', async t => {
  const f = await publication(t)
  const approvalId = await f.ask()
  const versionId = f.page.latestVersion!.id
  await f.prisma.knowledgePageVersion.delete({ where: { id: versionId } })
  const result = await decide(f.context, approvalId, 'decline', versionId) as { approval?: { status: string } }
  assert.equal(result.approval?.status, 'rejected', JSON.stringify(result))
  const receipt = await f.prisma.auditLog.findFirstOrThrow({
    where: { resourceId: approvalId, action: 'approval.rejected' },
  })
  assert.deepEqual(receipt.metadata && (receipt.metadata as object), {
    action: APPROVAL_ACTIONS.knowledgePagePublishV2, actorUserId: f.s.userId,
    agentCredentialId: f.context.actorContext.actionContext.agentCredentialId,
    argsHash: null, contextHash: (receipt.metadata as { contextHash: string }).contextHash,
    resolution: 'rejected', versionId, versionHash: null, via: 'mcp_agent_credential',
  })
})


for (const invalidation of ['revocation', 'token version'] as const) {
  dbTest('an approval refuses a connection invalidated before the call by ' + invalidation, async t => {
    const f = await publication(t)
    const id = await f.ask()
    if (invalidation === 'revocation') {
      await f.prisma.agentAccessCredential.update({
        where: { id: f.context.actorContext.actionContext.agentCredentialId }, data: { revokedAt: new Date() },
      })
    } else {
      await f.prisma.user.update({ where: { id: f.s.userId }, data: { tokenVersion: { increment: 1 } } })
    }
    assert.equal((await get(f.context, id) as { status: number }).status, 403)
    assert.equal((await decide(f.context, id) as { status: number }).status, 403)
    assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status, 'pending')
  })
}

dbTest('core reconciliation rechecks revocation after waiting for the page lock', async t => {
  const f = await coreApprovalContext(t)
  let result: Promise<unknown> | undefined
  await f.prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM knowledge_pages WHERE id = ${f.pageId}::uuid FOR UPDATE`
    result = call('nessie_agent_core_reconcile', f.context, {
      ...f.body, agentId: f.agent.id, action: 'use_draft', expectedLatestVersionId: f.draft.id,
    })
    await waitForBlockedWriter(tx)
    await tx.agentAccessCredential.update({
      where: { id: f.context.actorContext.actionContext.agentCredentialId }, data: { revokedAt: new Date() },
    })
  })
  assert.equal((await result as { code: string }).code, 'APPROVAL_AUTHORITY_DENIED')
  assert.equal((await f.read()).json().data.core.state, 'draft_pending')
})
