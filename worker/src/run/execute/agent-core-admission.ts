import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { parseRunCoreDocumentSnapshots } from '@nessie/db'
import {
  canReadKnowledgePageVersion,
  canReadSpace,
  coreDocumentFilename,
  createNativeKnowledgeProvider,
  ensureCanonicalAgentCore,
  loadActiveAgentCoreDocuments,
  loadSpaceViewer,
  readCanonicalMarkdownAttachment,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { admitTicketDeliveryPolicy, publishedReviewerPolicy } from '../ticket-work-delivery.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { RunExecuteJobPayload } from '@nessie/schemas'

import { fileServiceFor } from '../file-service.js'
import {
  recordKnowledgeSpaceRead,
  recordKnowledgeVersionRead,
} from '../pa-tools/knowledge-basis.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import type { RunContext } from './types.js'

type CoreAdmissionRun = {
  agent: {
    agentKind: 'personal_assistant' | 'shared'
    id: string
    ownerUserId: string | null
    parentAgentId: string | null
    systemManaged: boolean
    /** The agent's own team, where its documents home is. */
    teamId: string | null
  }
  coreDocumentCount: number
  coreDocumentsAdmittedAt: Date | null
  id: string
}

type CoreAdmissionResult = Pick<RunContext, 'consumedSources' | 'coreDocuments'>

/**
 * Provisions an ordinary agent's required files, pins their exact revisions to
 * the run, and reauthorizes every pinned source before opening any bytes. A
 * resumed run therefore cannot bypass a later entitlement revocation, while a
 * concurrent edit cannot mutate the instructions this run already admitted.
 */
export const admitRunAgentCore = async (input: {
  organizationId: string
  payload: RunExecuteJobPayload
  prisma: PrismaClient
  run: CoreAdmissionRun
  consumedSources?: RunContext['consumedSources']
}): Promise<CoreAdmissionResult> => {
  const { organizationId, payload, prisma, run } = input
  const sourceAgentId = run.agent.parentAgentId ?? run.agent.id
  const sourceSystemManaged = run.agent.parentAgentId
    ? (await prisma.agent.findFirst({
        where: { id: run.agent.parentAgentId, organizationId },
        select: { systemManaged: true },
      }))?.systemManaged === true
    : run.agent.systemManaged
  const consumedSources = input.consumedSources ?? createConsumedSourceSink()

  // App-provided agents expose code-owned read-only projections rather than
  // tenant-authored knowledge files. Never let stray mappings override that
  // blueprint contract; prompt assembly reads the row's projected AGENTS.md
  // and personality.md values through its labelled fallback.
  if (sourceSystemManaged) {
    if (!run.coreDocumentsAdmittedAt) {
      await prisma.run.update({
        where: { id: run.id },
        data: { coreDocumentCount: 0, coreDocumentsAdmittedAt: new Date() },
      })
    }
    return { consumedSources, coreDocuments: [] }
  }

  const files = fileServiceFor(prisma)
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async (attachmentId, tenantId) => {
      const opened = await files.openStream(attachmentId, tenantId)
      return opened?.stream ?? null
    },
  })

  // Creation can be interrupted after the agent row commits, and an older
  // marker-zero cutover can be incomplete. Run admission repairs either state
  // before selecting the immutable snapshot.
  if (!run.coreDocumentsAdmittedAt && !sourceSystemManaged) {
    await ensureCanonicalAgentCore(prisma, provider, files, {
      agentId: sourceAgentId,
      attribution: attributionFromActorContext(payload.actorContext, {
        agentId: run.agent.id,
        agentKind: run.agent.agentKind,
        runId: run.id,
      }),
      authorId: run.agent.id,
      authorType: 'agent',
      organizationId,
      provisionOnly: true,
      uploaderId: run.agent.ownerUserId,
    })
  }

  let coreViewers: Promise<{
    disclosureViewer: Awaited<ReturnType<typeof resolveDisclosureViewer>>
    spaceViewer: Awaited<ReturnType<typeof loadSpaceViewer>>
  }> | undefined
  const resolveCoreViewers = () => {
    coreViewers ??= (async () => {
      const effectiveUserId = payload.actorContext.actionContext.effectiveUserId
        ?? (payload.actorContext.actor.actorType === 'user'
          ? payload.actorContext.actor.actorId
          : undefined)
      const liveEntitlements = effectiveUserId
        ? await resolveRunLiveEntitlements(prisma, {
            organizationId,
            actorContext: payload.actorContext,
            uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
            userId: effectiveUserId,
          })
        : undefined
      const [spaceViewer, disclosureViewer] = await Promise.all([
        loadSpaceViewer(prisma, organizationId, {
          actorId: run.agent.id,
          actorType: 'agent',
        }, {
          ...(effectiveUserId ? { effectiveUserId } : {}),
          ...(liveEntitlements ? { liveEntitlements } : {}),
          teamId: run.agent.teamId,
        }),
        resolveDisclosureViewer(prisma, payload, organizationId, run.agent.teamId, liveEntitlements),
      ])
      return { disclosureViewer, spaceViewer }
    })()
    return coreViewers
  }
  const authorizeCoreRead = async (document: {
    basisScopes: Array<{ scopeId: string; scopeType: string }>
    disclosureSources: Array<{ sourceAuthorUserId: string | null; sourceChannelId: string }>
    spaceId: string
  }) => {
    const { disclosureViewer, spaceViewer } = await resolveCoreViewers()
    const space = await provider.getSpace(organizationId, document.spaceId)
    if (
      !space
      || space.ownerAgentId !== sourceAgentId
      || !canReadSpace(space, spaceViewer)
    ) {
      throw new Error('An agent core instruction home was deleted or is no longer readable')
    }
    if (!canReadKnowledgePageVersion(document, disclosureViewer)) {
      throw new Error('An agent core instruction source was revoked or is no longer readable')
    }
    // Stamp the source before opening bytes, matching an on-demand page read.
    recordKnowledgeSpaceRead({ consumedSources }, [space])
    recordKnowledgeVersionRead({ consumedSources }, document)
    return space
  }

  let admittedCoreDocumentCount = run.coreDocumentCount
  if (!run.coreDocumentsAdmittedAt) {
    const admittedCore = await loadActiveAgentCoreDocuments(prisma, {
      agentId: sourceAgentId,
      authorize: async (document) => { await authorizeCoreRead(document) },
      organizationId,
      readMarkdownAttachment: async (attachmentId, tenantId) => {
        const opened = await files.openStream(attachmentId, tenantId)
        return opened?.stream ?? null
      },
    })
    if (!sourceSystemManaged && admittedCore.length !== 2) {
      throw new Error('Every ordinary agent requires AGENTS.md and personality.md before a run can start')
    }
    const nowIso = new Date().toISOString()
    const snapshots = admittedCore.map((document) => ({
      id: randomUUID(),
      role: document.role,
      versionId: document.versionId,
      createdAt: nowIso,
    }))
    const versionIds = [...new Set(snapshots.map((s) => s.versionId))]
    await prisma.run.update({
      where: { id: run.id },
      data: {
        coreDocumentCount: admittedCore.length,
        coreDocumentsAdmittedAt: new Date(),
        coreDocumentSnapshots: snapshots as unknown as Prisma.InputJsonValue,
        coreDocumentVersionIds: versionIds,
      },
    })
    admittedCoreDocumentCount = admittedCore.length
  }

  const runSnapshotRow = await prisma.run.findUnique({
    where: { id: run.id },
    select: { coreDocumentSnapshots: true },
  })
  const parsedSnapshots = parseRunCoreDocumentSnapshots(runSnapshotRow?.coreDocumentSnapshots)
    .sort((a, b) => a.role.localeCompare(b.role))
  const snapshotVersionIds = [...new Set(parsedSnapshots.map((s) => s.versionId))]
  const versionRows = snapshotVersionIds.length === 0 ? [] : await prisma.knowledgePageVersion.findMany({
    where: { id: { in: snapshotVersionIds } },
    select: {
      attachmentId: true,
      basisScopes: { select: { scopeId: true, scopeType: true } },
      disclosureSources: {
        select: { sourceAuthorUserId: true, sourceChannelId: true },
      },
      id: true,
      page: {
        select: {
          coreDocumentFor: { select: { agentId: true, role: true } },
          deletedAt: true,
          documentRole: true,
          kind: true,
          parentPageId: true,
          projectId: true,
          sensitivityTier: true,
          spaceId: true,
          title: true,
          visibility: true,
        },
      },
      sourceContentHash: true,
      versionNumber: true,
    },
  })
  const versionById = new Map(versionRows.map((row) => [row.id, row]))
  const coreSnapshots = parsedSnapshots.flatMap((snap) => {
    const version = versionById.get(snap.versionId)
    return version ? [{ role: snap.role, version }] : []
  })
  if (coreSnapshots.length !== admittedCoreDocumentCount) {
    throw new Error('A core instruction source was deleted or revoked; start a new run after resolving it')
  }
  const coreDocuments = await Promise.all(coreSnapshots.map(async (snapshot) => {
    const page = snapshot.version.page
    if (
      page.deletedAt
      || page.kind !== 'file'
      || page.documentRole !== snapshot.role
      || page.parentPageId !== null
      || page.title !== coreDocumentFilename(snapshot.role)
      || page.coreDocumentFor?.agentId !== sourceAgentId
      || page.coreDocumentFor?.role !== snapshot.role
    ) {
      throw new Error(`Core snapshot ${snapshot.role} is no longer a canonical required file`)
    }
    if (!snapshot.version.attachmentId || !snapshot.version.sourceContentHash) {
      throw new Error(`Core snapshot ${snapshot.role} has no canonical Markdown source`)
    }
    const space = await authorizeCoreRead({
      basisScopes: snapshot.version.basisScopes,
      disclosureSources: snapshot.version.disclosureSources,
      spaceId: page.spaceId,
    })
    if (
      page.projectId !== space.projectId
      || page.sensitivityTier !== space.sensitivityTier
      || page.visibility !== space.visibility
    ) {
      throw new Error(`Core snapshot ${snapshot.role} no longer inherits its document home scope`)
    }
    const source = await readCanonicalMarkdownAttachment(async (attachmentId, tenantId) => {
      const opened = await files.openStream(attachmentId, tenantId)
      return opened?.stream ?? null
    }, snapshot.version.attachmentId, organizationId)
    if (source.sourceContentHash !== snapshot.version.sourceContentHash) {
      throw new Error(`Core snapshot ${snapshot.role} no longer matches its approved version`)
    }
    consumedSources.recordAdmittedVersion?.({ kind: 'knowledge_version', id: snapshot.version.id,
      version: String(snapshot.version.versionNumber), hash: snapshot.version.sourceContentHash })
    return { markdown: source.content, role: snapshot.role, versionId: snapshot.version.id }
  }))

  const workId = payload.actorContext.actionContext.ticketWorkId
  if (workId && payload.actorContext.actionContext.purpose === 'ticket.work') {
    await admitTicketDeliveryPolicy(prisma, { workId, organizationId, runId: run.id, agentId: run.agent.id,
      reviewer: publishedReviewerPolicy(coreDocuments) })
  }
  return { consumedSources, coreDocuments }
}

/** Admit instructions inside the job failure boundary, before any dispatch. */
export const admitContextAgentCore = async (
  prisma: PrismaClient, payload: RunExecuteJobPayload, context: RunContext,
): Promise<void> => {
  const run = await prisma.run.findUniqueOrThrow({
    where: { id: context.run.id, agentId: context.agent.id, threadId: context.run.threadId,
      thread: { channel: { organizationId: context.channel.organizationId } } },
    select: { id: true, coreDocumentCount: true, coreDocumentsAdmittedAt: true,
      agent: { select: { agentKind: true, id: true, ownerUserId: true,
        parentAgentId: true, systemManaged: true, teamId: true } } },
  })
  const admitted = await admitRunAgentCore({
    organizationId: context.channel.organizationId,
    payload,
    prisma,
    run,
    consumedSources: context.consumedSources,
  })
  context.coreDocuments = admitted.coreDocuments
}
