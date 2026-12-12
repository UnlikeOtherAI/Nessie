import { getGoal } from './goal-service.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import { buildVisibleAgentWhere, parseOutcomeJobArtifacts, type OutcomeJobArtifactRecord } from '@nessie/db'
import { canReadKnowledgePageVersion, canReadSpace, createNativeKnowledgeProvider,
  loadSpaceViewer, mapSpace, spaceInclude, viewerHoldsPageShare } from '@nessie/knowledge'
import { canUserReadDisclosureBasis, canUserReadRunDerivedRecord,
  resolveDisclosureViewer } from '@nessie/runtime'
import { z } from 'zod'
import { OutcomeJobRecordSchema, OutcomeJobSetupProposalSchema,
  type AuthorizedActionContext, type OutcomeJobRecord } from '@nessie/schemas'
import { resolveSpecialistViewer } from './agent-specialist-access.js'
import { isTaskAccessibleToUser } from './task-access.js'
import { OutcomeJobError, parsePinnedOutcomeProfileRevision } from './outcome-jobs.js'
import { canReadOutcomeSetup, requireReadableOutcomeJob } from './outcome-job-read-access.js'

type ReadOptions = { canReadAttachment?: (attachmentId: string) => Promise<boolean> }
type Viewer = Awaited<ReturnType<typeof requireReadableOutcomeJob>>['viewer']
type ArtifactRow = OutcomeJobArtifactRecord & {
  job: { originThreadId: string; leadAgentId: string }
}
const Basis = z.array(z.object({ scopeType: z.string(), scopeId: z.string() }).strict())

const artifactForViewer = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  viewer: Viewer,
  artifact: ArtifactRow,
  options: ReadOptions,
): Promise<OutcomeJobRecord['artifacts'][number] | null> => {
  const basis = Basis.safeParse(artifact.disclosureBasis)
  if (!basis.success) return null
  if (artifact.producedByRunId && !await canUserReadRunDerivedRecord(prisma, {
    organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements,
    runId: artifact.producedByRunId,
  })) return null
  if (basis.data.length) {
    const origin = await prisma.thread.findUnique({ where: { id: artifact.job.originThreadId },
      select: { channelId: true } })
    if (!origin || !await canUserReadDisclosureBasis(prisma, {
      organizationId: viewer.organizationId, userId: viewer.userId,
      uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements,
      agentId: artifact.producedByAgentId ?? artifact.job.leadAgentId,
      basis: basis.data, channelId: origin.channelId, messageId: null,
    })) return null
  }
  const disclosureViewer = await resolveDisclosureViewer(prisma, viewer.organizationId, viewer.userId, {
    teamId: viewer.teamId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements,
  })
  let href: string | undefined
  if (artifact.kind === 'document') {
    const page = await prisma.knowledgePage.findFirst({ where: {
      id: artifact.resourceId, organizationId: viewer.organizationId, deletedAt: null,
    }, select: { id: true, spaceId: true } })
    if (!page) return null
    const space = await prisma.knowledgeSpace.findFirst({ where: {
      id: page.spaceId, organizationId: viewer.organizationId, deletedAt: null,
    }, include: spaceInclude })
    if (!space) return null
    const entitlements = viewer.entitlements
    const spaceViewer = await loadSpaceViewer(prisma, viewer.organizationId,
      { actorType: 'user', actorId: viewer.userId }, { liveEntitlements: entitlements, teamId: viewer.teamId })
    const provider = createNativeKnowledgeProvider(prisma)
    const pageRecord = await provider.getPage(viewer.organizationId, page.id)
    if (!pageRecord) return null
    if (!canReadSpace(mapSpace(space), spaceViewer) && !await viewerHoldsPageShare(prisma, {
      organizationId: viewer.organizationId, actorType: 'user', page: pageRecord,
      viewer: spaceViewer, minimum: 'view',
    })) return null
    const versions = await provider.listVersions(viewer.organizationId, page.id)
    if (!versions.every((version) => canReadKnowledgePageVersion(version, disclosureViewer))) return null
    href = `/documents/${encodeURIComponent(page.spaceId)}/${encodeURIComponent(page.id)}`
  } else if (artifact.kind === 'task') {
    if (!await isTaskAccessibleToUser(prisma, viewer, artifact.resourceId)) return null
    const task = await prisma.task.findFirst({ where: { id: artifact.resourceId,
      organizationId: viewer.organizationId }, select: { projectId: true } })
    if (!task?.projectId) return null
    href = `/projects/${encodeURIComponent(task.projectId)}/board?task=${encodeURIComponent(artifact.resourceId)}`
  } else if (artifact.kind === 'attachment') {
    if (!options.canReadAttachment || !await options.canReadAttachment(artifact.resourceId)) return null
    href = `/api/attachments/${encodeURIComponent(artifact.resourceId)}`
  } else {
    try {
      const url = new URL(artifact.resourceId)
      if (url.protocol !== 'https:' || url.username || url.password) return null
      href = url.toString()
    } catch { return null }
  }
  return { id: artifact.id, kind: artifact.kind as OutcomeJobRecord['artifacts'][number]['kind'],
    resourceId: artifact.resourceId, href,
    ...(artifact.summary ? { summary: artifact.summary } : {}),
    ...(artifact.verifiedAt ? { verifiedAt: new Date(artifact.verifiedAt).toISOString() } : {}),
    createdAt: new Date(artifact.createdAt).toISOString() }
}

/** Rebuild every job detail from live requester, source and result entitlements. */
export const getOutcomeJobRecord = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  jobId: string,
  options: ReadOptions = {},
): Promise<OutcomeJobRecord> => {
  const { job, viewer } = await requireReadableOutcomeJob(prisma, context, jobId)
  const [revision, members, blocks, lead] = await Promise.all([
    job.currentSetupRevisionId ? prisma.outcomeJobSetupRevision.findUnique({
      where: { id: job.currentSetupRevisionId },
    }) : null,
    job.approvedSetupRevisionId ? prisma.outcomeJobSpecialist.findMany({ where: {
      outcomeJobId: job.id, setupRevisionId: job.approvedSetupRevisionId, enabled: true,
    } }) : [],
    prisma.outcomeJobAccessBlock.findMany({ where: { outcomeJobId: job.id }, orderBy: { createdAt: 'asc' } }),
    prisma.agent.findFirst({ where: { id: job.savedLeadAgentId ?? job.leadAgentId,
      organizationId: job.organizationId, deletedAt: null } }),
  ])
  const artifactRows: ArtifactRow[] = parseOutcomeJobArtifacts(job.artifacts)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .map((artifact) => ({ ...artifact, job: { originThreadId: job.originThreadId, leadAgentId: job.leadAgentId } }))
  const canReadRun = (runId: string) => canUserReadRunDerivedRecord(prisma, {
    organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: context.actionContext.uoaIdentity, liveEntitlements: viewer.entitlements, runId,
  })
  const setupReadable = await canReadOutcomeSetup(prisma, context, revision)
  const proposal = setupReadable && revision ? OutcomeJobSetupProposalSchema.parse(revision.proposal) : null
  const visibleBlocks = (await Promise.all(blocks.map(async (block) =>
    block.runId && await canReadRun(block.runId) ? block : null)))
    .filter((block): block is NonNullable<typeof block> => block !== null)
  const selected = new Map<string, string>()
  for (const member of proposal?.members ?? []) {
    if (member.routingProfileId && member.routingProfileRevisionId) {
      selected.set(member.routingProfileId, member.routingProfileRevisionId)
    }
  }
  for (const proposed of proposal?.proposedAgents ?? []) {
    if (proposed.routingProfileId && proposed.routingProfileRevisionId) {
      selected.set(proposed.routingProfileId, proposed.routingProfileRevisionId)
    }
  }
  const profileDetails: OutcomeJobRecord['profileDetails'] = []
  for (const [profileId, revisionId] of selected) {
    const pinned = await prisma.inferenceRoutingProfileRevision.findFirst({ where: {
      id: revisionId, profileId, organizationId: job.organizationId,
    } })
    if (!pinned) continue
    const detail = parsePinnedOutcomeProfileRevision(pinned.snapshot)
    const route = detail.routeGraph.stages[0]
    if (!route) continue
    profileDetails.push({ profileId, revisionId, label: detail.label,
      guidance: detail.guidance, intendedUses: detail.intendedUses,
      limitations: detail.limitations, provider: route.provider, model: route.model,
      ...(detail.costSource ? { costSource: detail.costSource } : {}),
      ...(detail.costUnit ? { costUnit: detail.costUnit } : {}),
      ...(detail.estimatedUnitCost === undefined ? {} : { estimatedUnitCost: detail.estimatedUnitCost }),
      ...(detail.pricingCurrency ? { pricingCurrency: detail.pricingCurrency } : {}),
      ...(detail.pricingAsOf ? { pricingAsOf: detail.pricingAsOf } : {}),
    })
  }
  const artifacts = (await Promise.all(artifactRows.map((artifact) =>
    artifactForViewer(prisma, context, viewer, artifact, options))))
    .filter((artifact): artifact is NonNullable<typeof artifact> => artifact !== null)
  const ordinaryLead = lead && !lead.systemManaged && await prisma.agent.findFirst({ where: {
    id: lead.id, organizationId: job.organizationId, AND: [buildVisibleAgentWhere(viewer)],
  }, select: { id: true } })
  const editor = await resolveSpecialistViewer(prisma, context)
  const systemLead = lead?.systemManaged ?? false
  const endpointIds = [...new Set(members.flatMap((member) =>
    [member.coordinatorAgentId, member.specialistAgentId]))]
    .filter((id) => !(systemLead && id === job.leadAgentId))
  const endpoints = await prisma.agent.findMany({ where: { id: { in: endpointIds },
    AND: [editor.where] } })
  const canEditTeam = endpoints.length === endpointIds.length
    && (await Promise.all(endpoints.map((agent) => editor.canEdit(agent)))).every(Boolean)
  const endpointById = new Map(endpoints.map((agent) => [agent.id, agent]))
  const routesMatch = members.every((member) => !member.routingProfileId
    || endpointById.get(member.specialistAgentId)?.routingProfileId === member.routingProfileId)
  const setup = proposal && revision ? { id: revision.id, revision: revision.revision,
    status: revision.approvedAt ? 'approved' as const : 'proposed' as const,
    proposal: proposal!,
    ...(revision.approvedByUserId ? { approvedByUserId: revision.approvedByUserId } : {}),
    ...(revision.approvedAt ? { approvedAt: revision.approvedAt.toISOString() } : {}),
    createdAt: revision.createdAt.toISOString() } : undefined
  const goal = job.goalMetadata ? await getGoal(prisma, context, { kind: 'outcome_job', id: job.id }) : null
  const assignmentUnavailable = goal !== null && goal.criteria.length === 0
  return OutcomeJobRecordSchema.parse({
    id: job.id, organizationId: job.organizationId, requesterUserId: job.requesterUserId,
    originThreadId: job.originThreadId, ...(job.rootRunId ? { rootRunId: job.rootRunId } : {}),
    leadAgentId: job.leadAgentId, ...(job.savedLeadAgentId ? { savedLeadAgentId: job.savedLeadAgentId } : {}),
    ...(job.savedAt ? { savedAt: job.savedAt.toISOString() } : {}),
    ...(job.projectId ? { projectId: job.projectId } : {}),
    ...(job.taskId ? { taskId: job.taskId } : {}),
    title: assignmentUnavailable ? goal!.objective : job.title,
    outcome: assignmentUnavailable ? goal!.objective : job.outcome, status: job.status,
    ...(setup && !assignmentUnavailable ? { setup } : {}),
    accessBlocks: (assignmentUnavailable ? [] : visibleBlocks).map((block) => ({ id: block.id, agentId: block.agentId,
      ...(block.runId ? { runId: block.runId } : {}),
      ...(block.delegationId ? { delegationId: block.delegationId } : {}),
      operation: block.operation, resourceRef: block.resourceRef,
      resourceKind: block.resourceKind, resourceId: block.resourceId,
      ...(block.toolId ? { toolId: block.toolId } : {}), status: block.status,
      ...(block.setupHref ? { setupHref: block.setupHref } : {}),
      createdAt: block.createdAt.toISOString(),
      ...(block.resolvedAt ? { resolvedAt: block.resolvedAt.toISOString() } : {}),
    })),
    artifacts: assignmentUnavailable ? [] : artifacts, profileDetails: assignmentUnavailable ? [] : profileDetails,
    ...(ordinaryLead ? { teamHref: `/admin/agents/${ordinaryLead.id}?tab=sub-agents${job.savedLeadAgentId || !job.rootRunId
      ? '' : `&job=${encodeURIComponent(job.rootRunId)}`}` } : {}),
    ...(goal ? { goal } : {}),
    canFinish: !job.goalMetadata && ['planning', 'working', 'needs_access'].includes(job.status)
      && (!job.currentSetupRevisionId || Boolean(job.approvedSetupRevisionId)),
    canSaveTeam: Boolean(!assignmentUnavailable && setupReadable && job.approvedSetupRevisionId
      && !job.savedLeadAgentId && members.length
      && canEditTeam && routesMatch),
    canStop: !['completed', 'stopped'].includes(job.status),
    createdAt: job.createdAt.toISOString(), updatedAt: job.updatedAt.toISOString(),
  })
}

/** Entitlement-scoped listing; filters narrow only when the caller asks. */
export const listOutcomeJobs = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  filters: { rootRunId?: string; originThreadId?: string } = {},
  options: ReadOptions = {},
): Promise<OutcomeJobRecord[]> => {
  if (context.actor.actorType !== 'user') {
    throw new OutcomeJobError('OUTCOME_JOB_USER_REQUIRED', 'An authorized person is required.')
  }
  const rows = await prisma.outcomeJob.findMany({ where: {
    organizationId: context.tenant.organizationId, requesterUserId: context.actor.actorId,
    ...(filters.rootRunId ? { rootRunId: filters.rootRunId } : {}),
    ...(filters.originThreadId ? { originThreadId: filters.originThreadId } : {}),
  }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true } })
  const visible: OutcomeJobRecord[] = []
  for (const row of rows) {
    try { visible.push(await getOutcomeJobRecord(prisma, context, row.id, options)) } catch (error) {
      if (!(error instanceof OutcomeJobError && error.statusCode === 404)) throw error
    }
  }
  return visible
}
