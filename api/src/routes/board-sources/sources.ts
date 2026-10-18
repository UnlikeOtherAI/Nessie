import type { FastifyInstance } from 'fastify'

import {
  AdapterNotRegisteredError,
  type ContainerDescription,
  resolveBoardSourceAdapter,
} from '@nessie/board-sources'
import {
  BOARD_SOURCE_SYNC_INITIAL_TOPIC,
  isAdminActor,
  parseLinearBoardConfig,
  BoardSourceDetailRecordSchema,
  BoardSourceRecordSchema,
  CreateBoardSourceBodySchema,
  PutBoardSourceMappingsBodySchema,
  UpdateBoardSourceBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { enqueueQueueJob, selectedTeamIdOf } from '@nessie/db'
import {
  boardSourceResultAuthorityFor, consumeBoardSourceResultAuthority,
  createBoardSource,
  createTaskFieldDefinition,
  deleteBoardSource,
  getBoardSourceDetail,
  findBoard,
  isBoardSourceError,
  listBoardSources,
  listBoardSourceIds,
  listTaskFieldDefinitions,
  loadBoardSourceConnectionContext,
  isBoardSourceCredentialError,
  putBoardSourceMappings,
  updateBoardSource,
  describeSourceLabels,
  linearReadableProjectIds, readLinearSourceAuthority,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { boardSourceRecordsForViewer } from '../../services/linear-source-records.js'
import type { RouteDeps } from '../types.js'
import { unregisterBoardSourceWebhook, webhookRemovalSelect } from '../../services/board-source-webhook-removal.js'

/**
 * A project's data sources. Reading them is part of reading the project;
 * attaching, mapping and removing them is administering it — with the extra
 * rule that the connection a source runs under must belong to whoever attaches
 * it, because a sync carries that person's delegated authority.
 */
export const registerBoardSourceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, encryptionKeyRing, requireActorContext, requireProjectModifier, isProjectAccessibleToActor } =
    deps

  const loadProject = async (actorContext: AuthorizedActionContext, projectId: string) => {
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) return null
    return prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId },
      select: { id: true, organizationId: true },
    })
  }

  const sourceError = (
    reply: Parameters<typeof sendApiError>[0],
    result: { error: string; detail?: string },
  ): void => {
    switch (result.error) {
      case 'SOURCE_NOT_FOUND':
        sendApiError(reply, 404, 'SOURCE_NOT_FOUND', 'Source not found')
        return
      case 'SOURCE_MANAGED_COLUMN_REQUIRED':
        sendApiError(reply, 409, 'SOURCE_MANAGED_COLUMN_REQUIRED',
          'Linear manages these workflow states automatically. Refresh the source settings before saving.')
        return
      case 'CONNECTION_NOT_FOUND':
        sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
        return
      case 'CONNECTION_NOT_OWNED':
        sendApiError(
          reply,
          403,
          'CONNECTION_NOT_OWNED',
          'A source runs under its connection owner’s account, so only they can point it at a project. Connect your own account first.',
        )
        return
      case 'IDENTITY_MAPPING_FORBIDDEN':
        sendApiError(
          reply,
          403,
          'IDENTITY_MAPPING_FORBIDDEN',
          'People mappings apply to every project that reads this workspace, so only somebody in all of those projects, or an organisation owner or admin, can change them.',
        )
        return
      case 'IDENTITY_TARGET_INVALID':
        sendApiError(
          reply,
          400,
          'IDENTITY_TARGET_INVALID',
          'A person can only be mapped to an active member or an agent of this organisation.',
        )
        return
      case 'CONTAINER_ALREADY_ATTACHED':
        sendApiError(
          reply,
          409,
          'CONTAINER_ALREADY_ATTACHED',
          'That container already feeds this project.',
        )
        return
      default:
        sendApiError(reply, 400, 'SOURCE_INVALID', result.detail ?? 'Source request refused')
    }
  }

  /** The adapter's description of a container, or null when it cannot be read. */
  const describe = async (
    connectionId: string,
    provider: 'jira' | 'linear' | 'trello' | 'github',
    container: Record<string, unknown>, actorContext: AuthorizedActionContext, projectId: string,
  ): Promise<ContainerDescription | null> => {
    const context = await loadBoardSourceConnectionContext(
      prisma,
      connectionId,
      encryptionKeyRing, { humanAuthority: deps.humanAuthority, projectId,
        organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId })
    if (isBoardSourceCredentialError(context)) return null
    try {
      return await resolveBoardSourceAdapter(provider).describeContainer(context, container)
    } catch {
      return null
    }
  }

  app.get('/api/projects/:projectId/sources', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId } = request.params as { projectId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const { boardId } = request.query as { boardId?: string }
    if (!boardId) {
      return createApiResponse(
        BoardSourceRecordSchema.array().parse(await boardSourceRecordsForViewer(prisma, actorContext,
          await listBoardSources(prisma, project.id), deps.personDisplays)),
      )
    }

    const board = await findBoard(prisma, project.id, boardId)
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return reply
    }
    if (board.filter.sources === 'native') return createApiResponse([])
    let iterationId: string | null | undefined
    if (board.style === 'scrum') {
      const active = await prisma.iteration.findFirst({
        where: { projectId: project.id, status: 'active' },
        select: { id: true },
      })
      iterationId = active?.id ?? null
    }
    const projectIds = board.managedSourceId ? await linearReadableProjectIds(prisma, board.id, {
      organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
      teamId: selectedTeamIdOf(actorContext.tenant), isOrganizationAdmin: isAdminActor(actorContext),
    }) : undefined
    const represented = await listBoardSourceIds(prisma, board, { iterationId,
      ...(projectIds ? { accessibleProjectIds: projectIds } : {}) })
    const owned = await prisma.boardSource.findMany({
      where: { boardId: board.id }, select: { id: true },
    })
    const candidates = [...new Set([...represented, ...owned.map((source) => source.id),
      ...(board.managedSourceId ? [board.managedSourceId] : [])])]
    const filterSources = board.filter.sources
    const sourceIds = Array.isArray(filterSources)
        ? candidates.filter((id) => filterSources.includes(id))
        : candidates
    return createApiResponse(
      BoardSourceRecordSchema.array().parse(await boardSourceRecordsForViewer(prisma, actorContext,
        await listBoardSources(prisma, project.id, sourceIds), deps.personDisplays,
        board.managedSourceId && !sourceIds.includes(board.managedSourceId) ? undefined : board)),
    )
  })

  app.post('/api/projects/:projectId/sources', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId } = request.params as { projectId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(CreateBoardSourceBodySchema, request.body, reply)
    if (!body) return reply
    if (body.boardId) {
      const home = await prisma.board.findFirst({
        where: { id: body.boardId, projectId: project.id, archivedAt: null }, select: { id: true },
      })
      if (!home) {
        sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
        return reply
      }
    }

    const connection = await prisma.boardSourceConnection.findFirst({
      where: { id: body.connectionId, organizationId: project.organizationId,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant) },
      select: { id: true, ownerUserId: true, provider: true },
    })
    if (!connection) {
      sendApiError(reply, 404, 'CONNECTION_NOT_FOUND', 'Connection not found')
      return reply
    }
    // Ownership is decided before the connection is used for anything. Reading
    // the container, seeding custom fields and listing containers all run on
    // the owner's delegated credential, so a non-owner must not reach even one
    // provider call or project write. `createBoardSource` repeats the check
    // for its other callers.
    if (connection.ownerUserId !== actorContext.actor.actorId) {
      sourceError(reply, { error: 'CONNECTION_NOT_OWNED' })
      return reply
    }

    let adapter
    try {
      adapter = resolveBoardSourceAdapter(connection.provider)
    } catch (cause) {
      if (cause instanceof AdapterNotRegisteredError) {
        sendApiError(reply, 503, 'PROVIDER_NOT_CONFIGURED', 'That provider is not configured.')
        return reply
      }
      throw cause
    }

    const description = await describe(connection.id, connection.provider, body.container, actorContext, project.id)
    if (!description) {
      sendApiError(
        reply,
        502,
        'CONTAINER_UNREADABLE',
        'That container could not be read with this connection.',
      )
      return reply
    }

    // Labels are first-class project labels, never a *Labels* custom field.
    // An adapter that lists them in `labels` no longer declares the field, so
    // the mapping is seeded from a stand-in entry; one that still declares a
    // `labels` field (until it moves over) maps onto the same native target.
    const fieldTargets: Record<string, string> = { labels: 'native:labels' }
    const declaresLabels = description.fields.some((field) => field.key === 'labels')
    const seededDescription = declaresLabels || !description.labels
      ? description
      : {
        ...description,
        fields: [
          ...description.fields,
          { key: 'labels', label: 'Labels', type: 'multi_select' as const },
        ],
      }

    // The adapter's other fields become custom fields of the project, reusing
    // an existing definition of the same name rather than making a duplicate.
    const existing = await listTaskFieldDefinitions(prisma, project.id)
    for (const field of description.fields) {
      if (field.key === 'labels') continue
      const match = existing.find(
        (definition) => definition.name === field.label && definition.type === field.type,
      )
      if (match) {
        fieldTargets[field.key] = `field:${match.id}`
        continue
      }
      const created = await createTaskFieldDefinition(prisma, project, {
        name: field.label,
        type: field.type,
        ...(field.options ? { options: field.options } : {}),
        createdByUserId: actorContext.actor.actorId,
      })
      if ('id' in created) fieldTargets[field.key] = `field:${created.id}`
    }

    const sourceContext = await loadBoardSourceConnectionContext(prisma, connection.id, encryptionKeyRing,
      { humanAuthority: deps.humanAuthority, projectId: project.id, organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant) })
    if (isBoardSourceCredentialError(sourceContext)) {
      sendApiError(reply, 409, 'CONNECTION_NEEDS_REAUTHORIZATION', 'Reconnect this account before attaching it.')
      return reply
    }
    const containers = await adapter.listContainers(sourceContext)
    const descriptor = containers.find(
      (candidate) =>
        JSON.stringify(candidate.container) === JSON.stringify(body.container),
    )
    if (!descriptor) {
      sendApiError(reply, 404, 'CONTAINER_NOT_FOUND', 'That container is not reachable.')
      return reply
    }

    const result = await createBoardSource(prisma, {
      boardId: body.boardId,
      projectId: project.id,
      organizationId: project.organizationId,
      connectionId: connection.id,
      provider: connection.provider,
      container: body.container,
      containerKey: descriptor.key,
      name: body.name ?? descriptor.label,
      createdByUserId: actorContext.actor.actorId,
      actorContext, sourceAuthority: boardSourceResultAuthorityFor(sourceContext),
      description: seededDescription,
      fieldTargets,
    })
    if (isBoardSourceError(result)) {
      sourceError(reply, result)
      return reply
    }
    // The container's labels exist, with their colours, on the default board
    // — where every synced ticket lands — before the first sync links any of
    // them, so the picker offers them from the moment of attach.
    if (description.labels && description.labels.length > 0) {
      await prisma.$transaction(async tx => {
        await consumeBoardSourceResultAuthority(tx,
          { id: result.id, sourceAuthority: boardSourceResultAuthorityFor(sourceContext) })
        await describeSourceLabels(tx,
          { id: result.id, organizationId: project.organizationId, projectId: project.id }, description.labels!)
      })
    }

    await enqueueQueueJob(prisma, {
      idempotencyKey: `board-source:initial:${result.id}`,
      payload: { sourceId: result.id, authorityEpochId: sourceContext.authorityEpochId },
      topic: BOARD_SOURCE_SYNC_INITIAL_TOPIC,
    })
    return reply.code(201).send(createApiResponse(BoardSourceRecordSchema.parse(result)))
  })

  app.get('/api/projects/:projectId/sources/:sourceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const source = await prisma.boardSource.findFirst({
      where: { id: sourceId, projectId: project.id },
      select: { connectionId: true, provider: true, container: true, linearBoardConfig: true },
    })
    if (!source) {
      sendApiError(reply, 404, 'SOURCE_NOT_FOUND', 'Source not found')
      return reply
    }
    if (parseLinearBoardConfig(source.linearBoardConfig)) {
      try { await readLinearSourceAuthority(prisma, sourceId, { userId: actorContext.actor.actorId,
        uoaIdentity: actorContext.actionContext.uoaIdentity },
          { humanAuthority: deps.humanAuthority }) } catch (error) {
        if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') {
          sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Access could not be verified. Try again shortly.')
          return reply
        }
        sendApiError(reply, 403, 'CONNECTION_NOT_OWNED',
          'Only the connection owner can read managed source configuration.')
        return reply
      }
    }
    const description = await describe(
      source.connectionId,
      source.provider,
      source.container as Record<string, unknown>, actorContext, project.id,
    )
    const detail = await getBoardSourceDetail(prisma, project.id, sourceId, description)
    if (isBoardSourceError(detail)) {
      sourceError(reply, detail)
      return reply
    }
    return createApiResponse(BoardSourceDetailRecordSchema.parse(detail))
  })

  app.patch('/api/projects/:projectId/sources/:sourceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(UpdateBoardSourceBodySchema, request.body, reply)
    if (!body) return reply

    const result = await updateBoardSource(prisma, project.id, sourceId, {
      ...body,
      actorContext, humanAuthority: deps.humanAuthority,
      actorUserId: actorContext.actor.actorId,
    })
    if (isBoardSourceError(result)) {
      sourceError(reply, result)
      return reply
    }
    return createApiResponse(BoardSourceRecordSchema.parse(result))
  })

  app.put('/api/projects/:projectId/sources/:sourceId/mappings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(PutBoardSourceMappingsBodySchema, request.body, reply)
    if (!body) return reply

    const result = await putBoardSourceMappings(prisma, project.id, sourceId, {
      ...body,
      actorContext, humanAuthority: deps.humanAuthority,
      actorUserId: actorContext.actor.actorId,
      viewer: {
        isOrganizationAdmin: isAdminActor(actorContext),
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
      },
    })
    if (isBoardSourceError(result)) {
      sourceError(reply, result)
      return reply
    }
    return createApiResponse(BoardSourceRecordSchema.parse(result))
  })

  // The explicit health transitions. Recovery is a person's decision, never a
  // side effect of a page load — docs/standards/capability-health-alerts.md.
  for (const [suffix, patch] of [
    ['sync', { nextRunAt: new Date(0) }],
    ['pause', { healthState: 'paused' as const, healthReason: 'PAUSED_BY_PERSON', nextRunAt: null }],
    ['resume', { healthState: 'active' as const, healthReason: null, nextRunAt: new Date(0) }],
    [
      'retry',
      {
        healthState: 'active' as const,
        healthReason: null,
        consecutiveFailures: 0,
        nextRunAt: new Date(0),
      },
    ],
  ] as const) {
    app.post(`/api/projects/:projectId/sources/:sourceId/${suffix}`, async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
      const project = await loadProject(actorContext, projectId)
      if (!project) {
        sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
        return reply
      }
      if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply

      const updated = await prisma.boardSource.updateMany({
        where: { id: sourceId, projectId: project.id },
        // `new Date(0)` means "due now" without letting a caller schedule the
        // future: the sweep claims anything whose `nextRunAt` has passed.
        data: 'nextRunAt' in patch && patch.nextRunAt instanceof Date
          ? { ...patch, nextRunAt: new Date() }
          : patch,
      })
      if (updated.count === 0) {
        sendApiError(reply, 404, 'SOURCE_NOT_FOUND', 'Source not found')
        return reply
      }
      return createApiResponse({ ok: true })
    })
  }

  app.delete('/api/projects/:projectId/sources/:sourceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId, sourceId } = request.params as { projectId: string; sourceId: string }
    const project = await loadProject(actorContext, projectId)
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply

    const source = await prisma.boardSource.findFirst({
      where: { id: sourceId, projectId: project.id }, select: webhookRemovalSelect,
    })
    await unregisterBoardSourceWebhook(deps, source)
    const result = await deleteBoardSource(prisma, project.id, sourceId)
    if (isBoardSourceError(result)) {
      sourceError(reply, result)
      return reply
    }
    return createApiResponse({ ok: true })
  })
}
