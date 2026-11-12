import { enqueueQueueJob, writeAuditEntryInTransaction } from '@nessie/db'
import {
  SpreadsheetEngineError,
  SpreadsheetServiceError,
  canWriteSpace,
  createSpreadsheetService,
  supportsKnowledgeCreationReceipts,
  toCollabParticipant,
  type KnowledgePageRecord,
  type SpreadsheetServiceDeps,
  type SpreadsheetWriteActor,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  SPREADSHEET_LIMITS,
  fallbackAgentBackgroundColor,
  type AuditAction,
  type AuthorizedActionContext,
  type CollabParticipant,
} from '@nessie/schemas'
import type { FastifyReply } from 'fastify'

import { organizationPersonNames } from '../services/organization-person-names.js'
import { sendApiError } from '../lib/api.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from './knowledge-base-access.js'

/**
 * The compaction topic. Declared beside its publisher;
 * `worker/src/control/spreadsheet-compact.ts` is its only consumer, and the
 * two constants are asserted equal in `api/test/spreadsheet-io.test.ts`.
 */
export const SPREADSHEET_COMPACT_TOPIC = 'spreadsheet.compact'

/**
 * Everything the three spreadsheet route modules share, built **once per
 * process**: the model cache is closure state of `createSpreadsheetService`,
 * so building this per request (or per route module) would give each of them
 * their own cache and defeat the point.
 */
export type SpreadsheetRouteContext = {
  service: ReturnType<typeof createSpreadsheetService>
  access: ReturnType<typeof createKnowledgeAccess>
}

export const createSpreadsheetRouteContext = (
  deps: KnowledgeRouteDeps,
): SpreadsheetRouteContext => {
  const access = createKnowledgeAccess(deps)
  const transactional = supportsKnowledgeCreationReceipts(access.provider) ? access.provider : null
  const service = createSpreadsheetService({
    prisma: deps.prisma,
    fileService: deps.fileService,
    createPageInTransaction: transactional
      ? (tx, input) => transactional.createPageInTransaction(tx, input) : undefined,
    createPage: (input) => access.provider.createPage(input),
    addFileVersion: (input) => access.provider.addFileVersion(input),
    // Each process publishes through its own transport; the worker hands in
    // its own, and a test hands in a recorder.
    publish: async (event, input) => {
      await deps.realtimeHub.publishDocumentEphemeral(
        input.pageId,
        input.organizationId,
        event,
        input.data,
      )
    },
    // Housekeeping, enqueued after the batch committed. The key is per page
    // and per cadence step, so two replicas crossing the threshold in the same
    // second enqueue one job rather than two xlsx writes.
    enqueueCompaction: async (input) => {
      await enqueueQueueJob(deps.prisma, {
        idempotencyKey: `sheet-compact:${input.pageId}:${Math.floor(
          input.seq / SPREADSHEET_LIMITS.compactEveryBatches,
        )}`,
        topic: SPREADSHEET_COMPACT_TOPIC,
        payload: {
          organizationId: input.organizationId,
          pageId: input.pageId,
          seq: input.seq,
        },
      })
    },
    // Written inside the batch's own transaction, so a batch that rolled back
    // never leaves an audit row claiming it landed.
    writeAudit: async (tx, entry) => {
      await writeAuditEntryInTransaction(tx, {
        organizationId: entry.organizationId,
        projectId: entry.projectId,
        teamId: entry.teamId,
        actorType: entry.actorType,
        actorId: entry.actorId,
        action: entry.action as AuditAction,
        resourceType: 'knowledge_page',
        resourceId: entry.resourceId,
        outcome: 'success',
        metadata: entry.metadata as Record<string, never>,
        requestId: `spreadsheet:${entry.resourceId}`,
      })
    },
  })
  return { service, access }
}

export type SpreadsheetDeps = SpreadsheetServiceDeps

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const runIdOf = (actorContext: AuthorizedActionContext): { runId?: string } => {
  const candidate = actorContext.actionContext.correlationId
  return candidate && UUID.test(candidate) ? { runId: candidate } : {}
}

/** The actor a batch is written as, and the display name presence stamps. */
export const spreadsheetActorFor = async (
  deps: KnowledgeRouteDeps,
  actorContext: AuthorizedActionContext,
): Promise<SpreadsheetWriteActor> => {
  const { actorType, actorId } = actorContext.actor
  if (actorType === 'agent') {
    const agent = await deps.prisma.agent.findFirst({
      where: { id: actorId, organizationId: actorContext.tenant.organizationId },
      select: { id: true, name: true },
    })
    return {
      type: 'agent',
      id: actorId,
      displayName: agent?.name ?? 'Agent',
      agentId: actorId,
      // `correlationId` is the run a tool call is running under; there is no
      // dedicated run field on the action context, and the run is what the
      // pre-edit version keys off. It is only ever a
      // run when it is a uuid — `run_id` is a UUID column and a correlation id
      // set by something else would fail the insert rather than the check.
      ...(runIdOf(actorContext)),
      ...(actorContext.actionContext.agentCredentialId
        ? { agentCredentialId: actorContext.actionContext.agentCredentialId }
        : {}),
    }
  }
  const names = await organizationPersonNames(deps.prisma, {
    organizationId: actorContext.tenant.organizationId, teamId: actorContext.tenant.teamId ?? '',
    uoaIdentity: actorContext.actionContext.uoaIdentity,
  }, deps.personDisplays)([actorId])
  return { type: 'user', id: actorId, displayName: names.get(actorId) ?? null }
}

export const spreadsheetAttribution = attributionFromActorContext

/**
 * One mapping from the service's failure vocabulary to a response, so a new
 * route cannot invent a different status for the same refusal. Anything that
 * is neither a `SpreadsheetServiceError` nor an engine refusal is re-thrown
 * for the framework's own handler — a bug should not be flattened into a 400.
 */
export const sendSpreadsheetError = (reply: FastifyReply, error: unknown): FastifyReply => {
  // The engine's own refusals: a range over the write cap, a sheet index that
  // does not exist, deleting a workbook's last sheet. They are the caller's
  // fault and have to read as 400s rather than as a server fault — the
  // structure and sort routes take an action shape the engine validates, so
  // this is the ordinary path for a malformed one, not an edge case.
  if (error instanceof SpreadsheetEngineError) {
    return sendApiError(reply, 400, error.code, error.message)
  }
  if (!(error instanceof SpreadsheetServiceError)) throw error
  return sendApiError(
    reply,
    error.statusCode,
    error.code,
    error.message,
    undefined,
    error.details,
  )
}

/** The actor as collaboration presence names it: a stable subject plus stamped name and colour. */
export const collabParticipantFor = async (
  deps: KnowledgeRouteDeps,
  actorContext: AuthorizedActionContext,
): Promise<CollabParticipant> => {
  const writer = await spreadsheetActorFor(deps, actorContext)
  if (writer.type !== 'agent') return toCollabParticipant(writer)
  const agent = await deps.prisma.agent.findFirst({
    where: { id: actorContext.actor.actorId, organizationId: actorContext.tenant.organizationId },
    select: { avatarBackgroundColor: true },
  })
  // An agent looks like itself everywhere: its avatar background, the same
  // colour the worker stamps on its own frames.
  return toCollabParticipant({
    ...writer,
    color: agent?.avatarBackgroundColor ?? fallbackAgentBackgroundColor(actorContext.actor.actorId),
  })
}

/** Loads a knowledge page and enforces the space's read or write grant. */
export type OpenKnowledgePage = (
  actorContext: AuthorizedActionContext,
  pageId: string,
  mode: 'read' | 'write',
  reply: FastifyReply,
) => Promise<{ page: KnowledgePageRecord; canWrite: boolean } | null>

/**
 * The one definition of "load a page and enforce its space", for every route
 * family that acts on a single page by id: the spreadsheet routes accept only
 * spreadsheets, the presence and live routes every kind with a presence
 * surface. Returns null having already answered when the caller may not
 * proceed — including for a page of a kind the family does not serve, which is
 * the same 404 as a missing page so a route reveals nothing about a page's kind.
 */
export const createPageOpener = (
  access: ReturnType<typeof createKnowledgeAccess>,
  options: { accepts: (page: KnowledgePageRecord) => boolean; notFoundMessage: string },
): OpenKnowledgePage => async (actorContext, pageId, mode, reply) => {
  const { provider, buildViewer, accessPageSpace, pageShareAllows } = access
  const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
  if (!page || !options.accepts(page)) {
    sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', options.notFoundMessage)
    return null
  }
  const viewer = await buildViewer(actorContext)
  // Both halves of the rule: the space grant, and every retained version
  // readable — a version's disclosure basis is what stops an agent's private
  // material reaching somebody the conversation was never shared with.
  if (!(await accessPageSpace(actorContext, page, viewer, mode, reply))) return null
  if (mode === 'write') return { page, canWrite: true }
  // A reader is told whether they may write, so a pane opens read-only rather
  // than discovering it on the first edit. The version half has already been
  // answered above and is not re-run — it would put a second `listVersions`
  // on the hottest read path — but *both* ways write can be true are asked,
  // because they are the two the write door itself accepts: the space grant,
  // and an `edit` share on this page or a folder above it.
  const space = await provider.getSpace(actorContext.tenant.organizationId, page.spaceId)
  if (space !== null && canWriteSpace(space, viewer)) return { page, canWrite: true }
  return { page, canWrite: await pageShareAllows(actorContext, page, viewer, 'write') }
}

/** Per-request authority with the existing process-owned workbook/model caches. */
export const spreadsheetReadServiceFor = (
  deps: KnowledgeRouteDeps, service: SpreadsheetServiceDeps, actor: AuthorizedActionContext,
): SpreadsheetServiceDeps => ({ ...service, personNames: organizationPersonNames(deps.prisma, {
  organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId ?? '',
  uoaIdentity: actor.actionContext.uoaIdentity,
}, deps.personDisplays) })
