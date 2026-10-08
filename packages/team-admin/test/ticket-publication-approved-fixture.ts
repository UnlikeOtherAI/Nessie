import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import type { NormalisedItem } from '@nessie/board-sources'
import { createLinearAdapter } from '../../board-source-linear/src/adapter.js'
import { bindTicketPublicationApproval } from '../src/ticket-publication-approval.js'
import { discardTicketCommentPublication } from '../src/ticket-publication-cleanup.js'
import { ticketPublicationHash } from '../src/ticket-publication-content.js'
import { publishApprovedTicketComment } from '../src/ticket-publication-publish.js'
import { reconcilePostedTicketPublication } from '../src/ticket-publication-reconcile.js'
import { hasUnsettledTicketPublications } from '../src/ticket-publication-route-fence.js'
import { assertLiveTicketPublication } from '../src/ticket-publication-authority.js'
import { prepareTicketCommentPublication } from '../src/ticket-publication-stage.js'
import { seedTicketPublication } from './ticket-publication-db-fixture.js'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwTT3wHwAEhwJaH2s03gAAAABJRU5ErkJggg==', 'base64')
const manageSource = async (s: Awaited<ReturnType<typeof seedTicketPublication>>) => {
  const anchor = await s.prisma.project.create({ data: {
    organizationId: s.org.id, teamId: s.team.id, name: 'KiloMayo' } })
  const aggregate = await s.prisma.board.create({ data: {
    organizationId: s.org.id, projectId: anchor.id, name: 'All', position: 0 } })
  const fallback = await s.prisma.board.create({ data: {
    organizationId: s.org.id, projectId: anchor.id, name: 'Uncategorized', position: 1 } })
  const externalProjectId = randomUUID()
  const config = { aggregateBoardId: aggregate.id, fallback: { projectId: anchor.id, boardId: fallback.id },
    projectIds: null, projectRoutes: [{ externalProjectId, externalProjectName: 'Dev',
      projectId: s.project.id, boardId: s.board.id, archived: false }] }
  await s.prisma.boardSource.update({ where: { id: s.source.id }, data: {
    projectId: anchor.id, boardId: aggregate.id, linearBoardConfig: config } })
  await s.prisma.taskExternalLink.update({ where: { taskId: s.task.id }, data: {
    remoteProjectKnown: true, remoteProjectId: externalProjectId } })
  return config
}
export const seedApproved = async (managed = false) => {
  const s = await seedTicketPublication()
  const managedConfig = managed ? await manageSource(s) : null
  const original = await s.files.store({ organizationId: s.org.id, uploaderId: s.user.id,
    filename: 'login.png', mime: 'image/png', body: Readable.from(png),
    attribution: { organizationId: s.org.id, actorId: s.user.id, userId: s.user.id } })
  const draft = await prepareTicketCommentPublication(s.prisma, { ...s.input,
    body: `The login error is fixed.\n\n![Login](/api/attachments/${original.attachment.id})`,
    attachmentIds: [original.attachment.id], awaitsAnswer: true,
  }, { fileService: s.files, encryptionSecret: 'fixture', canOwnerReadOriginal: async () => true })
  const proof = randomUUID()
  const approval = await s.prisma.approvalRequest.create({ data: { organizationId: s.org.id,
    teamId: s.team.id, channelId: s.channel.id, runId: s.run.id, agentId: s.agent.id,
    requesterId: s.agent.id, action: 'tool.invoke', reason: 'Publish exact comment',
    continuationToken: proof, toolName: 'ticket_comment_add', argsHash: ticketPublicationHash(draft),
    resumeState: { args: draft }, requiredApproverUserId: s.user.id, expiresAt: new Date(Date.now() + 60_000) } })
  await bindTicketPublicationApproval(s.prisma, { publicationId: draft.publicationId, approvalId: approval.id,
    organizationId: s.org.id, teamId: s.team.id })
  await s.prisma.approvalRequest.update({ where: { id: approval.id }, data: { status: 'approved',
    resolverId: s.user.id, resolvedAt: new Date(), proofConsumedAt: new Date() } })
  const run = await s.prisma.run.create({ data: { agentId: s.agent.id, threadId: s.thread.id,
    triggerId: s.trigger.id, ticketWorkId: s.work.id, status: 'running', continuationOfRunId: s.run.id } })
  await s.prisma.run.update({ where: { id: s.run.id }, data: { status: 'completed' } })
  const receipt = { approvalId: approval.id, proof, organizationId: s.org.id, teamId: s.team.id,
    agentId: s.agent.id, runId: run.id, threadId: s.thread.id, ticketWorkId: s.work.id,
    taskId: s.task.id, basisHash: draft.basisHash }
  const actor = { organizationId: s.org.id, teamId: s.team.id, userId: null, isOrganizationAdmin: false,
    agentId: s.agent.id, unattended: true, origin: { kind: 'agent' as const, agentId: s.agent.id, runId: run.id } }
  const item: NormalisedItem = { externalId: draft.externalIssueId, externalKey: 'KM-1',
    url: 'https://linear.app/fixture/issue/KM-1', title: 'Login fails', description: null,
    stateId: 'in-progress', stateName: 'In progress',
    externalProjectId: managedConfig?.projectRoutes[0]?.externalProjectId ?? null, assignee: null,
    priority: null, dueDate: null, labels: [], fields: {}, archived: false,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  const calls: string[] = []
  const signals: { scopes: unknown; input: { event: string; data: unknown; idempotencyKey?: string } }[] = []
  const assetUrl = `https://uploads.linear.app/fixture/${randomUUID()}/login.png`
  const adapter = { ...createLinearAdapter({}), fetchItems: async () => [item],
    uploadAsset: async (_ctx: unknown, asset: { bytes: Uint8Array; beforeEffect?: () => Promise<void> }) => {
      await asset.beforeEffect?.()
      assert.equal(asset.bytes.byteLength, draft.files[0]!.sizeBytes)
      assert.equal(createHash('sha256').update(asset.bytes).digest('hex'), draft.files[0]!.sha256)
      calls.push('upload')
      return { assetUrl }
    },
    createComment: async (_ctx: unknown, _container: unknown, _issue: unknown, body: string,
      options?: { beforeEffect?: () => Promise<void> }) => {
      await options?.beforeEffect?.()
      calls.push('comment')
      assert.equal(body.includes(original.attachment.id), false)
      assert.equal(body.includes(draft.files[0]!.attachmentId), false)
      assert.ok(body.includes(assetUrl))
      return { externalId: randomUUID(), issueExternalId: draft.externalIssueId, body, author: null,
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
    } }
  const deps = { files: s.files, encryptionSecret: 'fixture',
    realtime: { publishWs: async (scopes: unknown,
      input: { event: string; data: unknown; idempotencyKey?: string }) => { signals.push({ scopes, input }) } },
    currentBasis: () => ({
    basis: s.input.basis, privateSources: s.input.privateSources }), resolveAdapter: () => adapter,
    loadConnection: async () => ({ connectionId: s.connection.id, organizationId: s.org.id,
      ownerUserId: s.user.id, provider: 'linear' as const, externalAccountId: s.connection.externalAccountId,
      externalTenantId: s.connection.externalTenantId, credential: { accessToken: 'synthetic-test-only', scopes: ['read', 'write'] } }) }
  return { ...s, original, draft, receipt, actor, deps, calls, signals, assetUrl, adapter, item, managedConfig }
}

