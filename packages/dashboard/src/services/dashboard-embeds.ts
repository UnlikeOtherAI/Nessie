/**
 * Snapshots, embed placements, and grants.
 *
 * The rule this file exists to enforce: **embedding grants nothing**. A
 * placement row records where a widget sits; it never confers the right to read
 * it. Every read runs both checks — may the viewer reach the container, and may
 * they reach the resource — so a copied embed id, widget id or snapshot id
 * bypasses neither.
 *
 * A snapshot freezes BYTES, not permission. The dataset is pinned by a foreign
 * key so retention cannot delete it out from under a quotation in a message,
 * but the right to read that quotation is re-resolved live on every view.
 */

import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { assertDashboardAccess, resolveDashboardAccess } from '../access.js'
import type { DashboardContext } from './dashboards.js'
import { DashboardServiceError } from './dashboards.js'
import {
  assertDashboardSourcesReadableForViewer, assertDashboardContentReadable, publicProjectInSelectedTeam,
} from './dashboard-source-access.js'

export type EmbedMode = 'live' | 'static'

/**
 * Freezes a widget: its validated spec plus the exact dataset behind it, copied
 * so later edits and retention cannot change what was quoted.
 */
export const freezeWidgetSnapshot = async (
  context: DashboardContext,
  input: { widgetId: string; byAgent?: boolean },
) => {
  const { prisma, actor } = context
  await assertDashboardAccess({
    prisma,
    membership: context.membership,
    actor,
    resource: { type: 'widget', id: input.widgetId },
    capability: 'view',
  })

  const widget = await prisma.dashboardWidget.findFirst({
    where: { id: input.widgetId, organizationId: actor.organizationId },
    include: {
      source: { select: { latestDatasetId: true, authorityUserId: true } },
      dashboard: { select: { projectId: true, presentation: true } },
    },
  })
  if (!widget) {
    throw new DashboardServiceError(404, 'DASHBOARD_WIDGET_NOT_FOUND', 'widget not found')
  }
  if (!widget.source.latestDatasetId) {
    throw new DashboardServiceError(
      409,
      'DASHBOARD_NO_DATA_TO_FREEZE',
      'this widget has no data yet, so there is no moment to freeze',
    )
  }
  await assertDashboardContentReadable(context, {
    id: widget.dashboardId, organizationId: actor.organizationId, ...widget.dashboard,
  })
  await assertDashboardSourcesReadableForViewer(context, {
    id: widget.dashboardId, organizationId: actor.organizationId, projectId: widget.dashboard.projectId,
  }, [widget.sourceId])

  return prisma.dashboardWidgetSnapshot.create({
    data: {
      organizationId: actor.organizationId,
      widgetId: widget.id,
      dashboardId: widget.dashboardId,
      kind: widget.kind,
      schemaVersion: widget.schemaVersion,
      spec: widget.spec as Prisma.InputJsonValue,
      datasetId: widget.source.latestDatasetId,
      takenByType: input.byAgent ? 'agent' : 'user',
      takenById: actor.userId,
      authorityLabel: null,
    },
  })
}

/**
 * Creates a placement, after proving the actor may both read the resource and
 * post into the target.
 *
 * An agent may place a widget only where the audience can ALREADY reach it: it
 * cannot widen an audience, so if the target lacks access the caller gets
 * `DASHBOARD_SHARE_REQUIRED` and a human decides.
 */
export const createEmbedPlacement = async (
  context: DashboardContext,
  input: {
    mode: EmbedMode
    widgetId?: string
    widgetSnapshotId?: string
    targetType: 'message' | 'knowledge_page_version'
    targetId: string
    byAgent?: boolean
  },
) => {
  const { prisma, actor, membership } = context

  if (input.mode === 'live' && !input.widgetId) {
    throw new DashboardServiceError(400, 'DASHBOARD_EMBED_INVALID', 'a live embed needs a widgetId')
  }
  if (input.mode === 'static' && !input.widgetSnapshotId) {
    throw new DashboardServiceError(
      400,
      'DASHBOARD_EMBED_INVALID',
      'a static embed needs a widgetSnapshotId',
    )
  }

  const resource = input.mode === 'live'
    ? ({ type: 'widget', id: input.widgetId as string } as const)
    : ({ type: 'widget_snapshot', id: input.widgetSnapshotId as string } as const)

  await assertDashboardAccess({
    prisma,
    membership,
    actor,
    resource,
    capability: 'view',
  })

  const targetReadable = input.targetType === 'message'
    ? await membership.canReadMessage(actor.userId, input.targetId)
    : await membership.canReadKnowledgePageVersion(actor.userId, input.targetId)
  if (!targetReadable) {
    throw new DashboardServiceError(
      403,
      'DASHBOARD_EMBED_TARGET_FORBIDDEN',
      'you cannot post into that container',
    )
  }

  if (input.byAgent) {
    // An agent never widens reach. The audience must already be able to read
    // the resource, or a person has to make that call.
    const audienceHasAccess = await embedAudienceAlreadyReaches(context, {
      resource,
      targetType: input.targetType,
      targetId: input.targetId,
    })
    if (!audienceHasAccess) {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SHARE_REQUIRED',
        'the people in that conversation cannot see this dashboard yet. '
        + 'A person with sharing rights has to grant access before it can be posted there.',
      )
    }
  }

  const id = randomUUID()
  const placement = {
    id,
    organizationId: actor.organizationId,
    mode: input.mode,
    widgetId: input.mode === 'live' ? (input.widgetId as string) : null,
    widgetSnapshotId: input.mode === 'static' ? (input.widgetSnapshotId as string) : null,
    targetType: input.targetType,
    targetId: input.targetId,
    createdBy: actor.userId,
    createdAt: new Date(),
  }
  await prisma.operationReceipt.create({
    data: {
      scopeKind: OPERATION_RECEIPT_SCOPE.DASHBOARD_EMBED_PLACEMENT,
      scopeId: `${input.targetType}:${input.targetId}`,
      operationKey: id,
      organizationId: actor.organizationId,
      status: input.mode,
      payload: {
        id,
        mode: placement.mode,
        widgetId: placement.widgetId,
        widgetSnapshotId: placement.widgetSnapshotId,
        targetType: placement.targetType,
        targetId: placement.targetId,
        createdBy: placement.createdBy,
      },
    },
  })

  // The message feed renders from `metadata.dashboardEmbeds`. It is written
  // HERE, server-side, and never accepted from a client — a message must not be
  // able to claim it carries a widget it was never given. The value is only an
  // id; visibility is still resolved per viewer on every read.
  if (input.targetType === 'message') {
    const message = await prisma.message.findFirst({
      where: { id: input.targetId },
      select: { metadata: true },
    })
    const metadata = (message?.metadata ?? {}) as Record<string, unknown>
    const existing = Array.isArray(metadata.dashboardEmbeds) ? metadata.dashboardEmbeds : []
    await prisma.message.update({
      where: { id: input.targetId },
      data: {
        metadata: {
          ...metadata,
          dashboardEmbeds: [...existing, { embedId: placement.id }],
        } as Prisma.InputJsonValue,
      },
    })
  }

  return placement
}

/**
 * Whether the target's audience can already reach the resource without a new
 * grant. Conservative: a channel counts only when the dashboard's own home or
 * an explicit grant already covers that channel.
 */
const embedAudienceAlreadyReaches = async (
  context: DashboardContext,
  input: {
    resource: { type: 'widget' | 'widget_snapshot'; id: string }
    targetType: 'message' | 'knowledge_page_version'
    targetId: string
  },
): Promise<boolean> => {
  const { prisma, actor } = context

  const dashboardId = input.resource.type === 'widget'
    ? (await prisma.dashboardWidget.findFirst({
      where: { id: input.resource.id, organizationId: actor.organizationId },
      select: { dashboardId: true },
    }))?.dashboardId
    : (await prisma.dashboardWidgetSnapshot.findFirst({
      where: { id: input.resource.id, organizationId: actor.organizationId },
      select: { dashboardId: true },
    }))?.dashboardId
  if (!dashboardId) return false

  const dashboard = await prisma.dashboard.findFirst({
    where: { id: dashboardId, organizationId: actor.organizationId },
    select: { projectId: true },
  })
  if (!dashboard) return false

  if (input.targetType === 'message') {
    const message = await prisma.message.findFirst({
      where: { id: input.targetId },
      select: { thread: { select: { channel: { select: { id: true, projectId: true } } } } },
    })
    const channel = message?.thread?.channel
    if (!channel) return false
    // A channel inside the dashboard's own project is already its audience:
    // placing it there reaches nobody new. Anywhere else needs a grant.
    if (channel.projectId === dashboard.projectId) return true
    const channelId = channel.id

    const grant = await prisma.dashboardGrant.findFirst({
      where: {
        organizationId: actor.organizationId,
        resourceType: 'dashboard',
        resourceId: dashboardId,
        subjectType: 'channel',
        subjectId: channelId,
        revokedAt: null,
      },
      select: { id: true },
    })
    return Boolean(grant)
  }

  const version = await prisma.knowledgePageVersion.findFirst({
    where: { id: input.targetId },
    select: { page: { select: { spaceId: true } } },
  })
  const spaceId = version?.page?.spaceId
  if (!spaceId) return false
  const grant = await prisma.dashboardGrant.findFirst({
    where: {
      organizationId: actor.organizationId,
      resourceType: 'dashboard',
      resourceId: dashboardId,
      subjectType: 'knowledge_space',
      subjectId: spaceId,
      revokedAt: null,
    },
    select: { id: true },
  })
  return Boolean(grant)
}

/** A presented dashboard is also a reference in a channel, so it cannot widen reach. */
export const assertDashboardAudienceForChannel = async (
  context: DashboardContext,
  input: {
    dashboardId: string
    channelId: string
    /**
     * This channel is the acting person's own structurally single-user home
     * DM: the only human who can read it is that person. Presenting anything
     * they can already read into it therefore reaches nobody new — which
     * covers both the dashboard itself and any source whose audience basis is
     * that person alone. Only the worker sets it, and only after its
     * global-home predicate has proved the room really is that shape.
     */
    allowOwnerPersonalDm?: boolean
  },
): Promise<void> => {
  const dashboard = await context.prisma.dashboard.findFirst({
    where: { id: input.dashboardId, organizationId: context.actor.organizationId },
    select: { projectId: true },
  })
  if (!dashboard) throw new DashboardServiceError(404, 'DASHBOARD_NOT_FOUND', 'dashboard not found')
  const channel = await context.prisma.channel.findFirst({
    where: { id: input.channelId, organizationId: context.actor.organizationId },
    select: { projectId: true },
  })
  // Two ways presenting reaches nobody new:
  //
  //   - the room is inside the dashboard's own project, so its readers are
  //     already the dashboard's audience. This replaced two arms that cannot
  //     exist now that a dashboard has one home: an organization home reaching
  //     the whole tenant, and a channel home matching this exact room.
  //   - the room is the acting person's own structurally single-user home DM,
  //     where the only human reader is that person — and the caller has
  //     already proved they can read this dashboard. A Dashboard Designer run
  //     builds a dashboard in a project and then shows it back in that DM;
  //     without this the reply would be refused for widening an audience of
  //     one to an audience of one. The worker opts in only after its
  //     global-home predicate proves the structural fact.
  const homeCoversChannel = channel?.projectId === dashboard.projectId
    || input.allowOwnerPersonalDm === true
  const grant = homeCoversChannel ? null : await context.prisma.dashboardGrant.findFirst({
    where: {
      organizationId: context.actor.organizationId,
      resourceType: 'dashboard',
      resourceId: input.dashboardId,
      subjectType: 'channel',
      subjectId: input.channelId,
      revokedAt: null,
    },
    select: { id: true },
  })
  if (!homeCoversChannel && !grant) {
    throw new DashboardServiceError(
      409,
      'DASHBOARD_SHARE_REQUIRED',
      'this conversation does not already have access to the dashboard',
    )
  }

  const materials = await context.prisma.dashboardSourceMaterial.findMany({
    where: {
      organizationId: context.actor.organizationId,
      source: { widgets: { some: { dashboardId: input.dashboardId } } },
    },
    select: { accessBasis: true },
  })
  for (const material of materials) {
    const basis = Array.isArray(material.accessBasis) ? material.accessBasis : null
    if (!basis || basis.length === 0) {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SOURCE_AUDIENCE_MISMATCH',
        'the source has no verified audience basis',
      )
    }
    // Every consumed source must cover this audience. One broad scope never
    // declassifies another private scope carried by the same material.
    const checks = await Promise.all(basis.map(async (scope) => {
      if (!scope || typeof scope !== 'object') return false
      const value = scope as { scopeType?: unknown; scopeId?: unknown }
      return (value.scopeType === 'organization' && value.scopeId === context.actor.organizationId)
        || (value.scopeType === 'channel' && value.scopeId === input.channelId)
        || (value.scopeType === 'team' && value.scopeId === context.membership.selectedTeamId
          && (input.allowOwnerPersonalDm === true || (channel?.projectId
            && await context.membership.isProjectInSelectedTeam(channel.projectId))))
        || (value.scopeType === 'project' && typeof value.scopeId === 'string'
          && (value.scopeId === channel?.projectId || await publicProjectInSelectedTeam(context, value.scopeId)))
        || (input.allowOwnerPersonalDm === true
          && value.scopeType === 'user' && value.scopeId === context.actor.userId)
    }))
    if (!checks.every(Boolean)) {
      throw new DashboardServiceError(
        409,
        'DASHBOARD_SOURCE_AUDIENCE_MISMATCH',
        'this conversation is not entitled to every source used by the dashboard',
      )
    }
  }
}

/**
 * Resolves an embed for a viewer. Both checks, every time — this is the single
 * read path all three surfaces share.
 */
export const resolveEmbedForViewer = async (
  context: DashboardContext,
  input: { embedId: string },
): Promise<
  | { visible: false }
  | {
    visible: true
    mode: EmbedMode
    widgetId: string | null
    widgetSnapshotId: string | null
  }
> => {
  const { prisma, actor } = context
  const receipt = await prisma.operationReceipt.findFirst({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.DASHBOARD_EMBED_PLACEMENT,
      operationKey: input.embedId,
      organizationId: actor.organizationId,
    },
    select: { status: true, payload: true },
  })
  const raw = receipt?.payload && typeof receipt.payload === 'object' && !Array.isArray(receipt.payload)
    ? (receipt.payload as Record<string, unknown>)
    : null
  if (!raw || typeof raw.mode !== 'string' || typeof raw.targetType !== 'string' || typeof raw.targetId !== 'string') {
    return { visible: false }
  }
  const placement = {
    mode: raw.mode,
    widgetId: typeof raw.widgetId === 'string' ? raw.widgetId : null,
    widgetSnapshotId: typeof raw.widgetSnapshotId === 'string' ? raw.widgetSnapshotId : null,
    targetType: raw.targetType,
    targetId: raw.targetId,
  }

  const resource = placement.mode === 'live'
    ? ({ type: 'widget', id: placement.widgetId as string } as const)
    : ({ type: 'widget_snapshot', id: placement.widgetSnapshotId as string } as const)

  const decision = await resolveDashboardAccess({
    prisma,
    membership: context.membership,
    actor,
    resource,
    capability: 'view',
    container: {
      type: placement.targetType as 'message' | 'knowledge_page_version',
      id: placement.targetId,
    },
  })
  if (!decision.allowed) return { visible: false }

  return {
    visible: true,
    mode: placement.mode as EmbedMode,
    widgetId: placement.widgetId,
    widgetSnapshotId: placement.widgetSnapshotId,
  }
}

/** Replaces the placements recorded for one knowledge page version. */
export const syncKnowledgePagePlacements = async (
  context: DashboardContext,
  input: { versionId: string; embedIds: string[] },
): Promise<void> => {
  const { prisma, actor } = context
  await prisma.operationReceipt.deleteMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.DASHBOARD_EMBED_PLACEMENT,
      scopeId: `knowledge_page_version:${input.versionId}`,
      organizationId: actor.organizationId,
      operationKey: { notIn: input.embedIds.length > 0 ? input.embedIds : ['00000000-0000-0000-0000-000000000000'] },
    },
  })
}

export const grantDashboardAccess = async (
  context: DashboardContext,
  input: {
    dashboardId: string
    subjectType: 'user' | 'agent' | 'channel' | 'team' | 'project' | 'knowledge_space'
    subjectId: string
    level: 'view' | 'edit'
  },
) => {
  const { prisma, actor } = context
  // Sharing is its own capability: an editor cannot hand out access it was
  // given, and a sharer can never grant a level it does not hold.
  await assertDashboardAccess({
    prisma,
    membership: context.membership,
    actor,
    resource: { type: 'dashboard', id: input.dashboardId },
    capability: 'share',
  })
  if (input.level === 'edit') {
    await assertDashboardAccess({
      prisma,
      membership: context.membership,
      actor,
      resource: { type: 'dashboard', id: input.dashboardId },
      capability: 'edit',
    })
  }

  return prisma.dashboardGrant.upsert({
    where: {
      resourceType_resourceId_subjectType_subjectId: {
        resourceType: 'dashboard',
        resourceId: input.dashboardId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
      },
    },
    create: {
      organizationId: actor.organizationId,
      resourceType: 'dashboard',
      resourceId: input.dashboardId,
      subjectType: input.subjectType,
      subjectId: input.subjectId,
      level: input.level,
      createdBy: actor.userId,
    },
    update: { level: input.level, revokedAt: null },
  })
}

export const revokeDashboardGrant = async (
  context: DashboardContext,
  input: { grantId: string },
) => {
  const { prisma, actor } = context
  const grant = await prisma.dashboardGrant.findFirst({
    where: { id: input.grantId, organizationId: actor.organizationId },
    select: { id: true, resourceId: true },
  })
  if (!grant) {
    throw new DashboardServiceError(404, 'DASHBOARD_GRANT_NOT_FOUND', 'grant not found')
  }
  await assertDashboardAccess({
    prisma,
    membership: context.membership,
    actor,
    resource: { type: 'dashboard', id: grant.resourceId },
    capability: 'share',
  })
  return prisma.dashboardGrant.update({
    where: { id: grant.id },
    data: { revokedAt: new Date() },
  })
}

export const listDashboardGrants = async (
  context: DashboardContext,
  input: { dashboardId: string },
) => {
  await assertDashboardAccess({
    prisma: context.prisma,
    membership: context.membership,
    actor: context.actor,
    resource: { type: 'dashboard', id: input.dashboardId },
    capability: 'view',
  })
  return context.prisma.dashboardGrant.findMany({
    where: {
      organizationId: context.actor.organizationId,
      resourceType: 'dashboard',
      resourceId: input.dashboardId,
      revokedAt: null,
    },
    orderBy: { createdAt: 'asc' },
  })
}
