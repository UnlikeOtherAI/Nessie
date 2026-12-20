import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient, type FinanceDraft, type FinanceDraftOperation } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { FileService } from '@nessie/runtime'
import { FinanceDraftContentSchema, FinanceDraftWriteSchema, FinanceDraftDeleteSchema,
  FinanceDraftInventoryQuerySchema, FinanceDraftInventorySchema, FinanceDraftRecordSchema,
  FinanceDraftCapabilitiesSchema,
  type AuthorizedActionContext, type PolicyAction, type FinanceDraftWrite, type FinanceDraftDelete,
  type FinanceDraftInventoryQuery, type FinanceClientResolution, type FinanceDraftEvidenceQuery,
  FinanceDraftEvidenceSourceSchema, type FinanceDraftEvidenceSource } from '@nessie/schemas'
import type { createFinanceClientService } from '../finance-clients/service.js'
import { pairedFinanceAuditMetadata } from '../finance-paired-access.js'
import { canonicalFinanceCrmEndpoint } from '../finance-clients/namespace.js'
import { financeDraftPolicyActor, requireFinanceDraftAccess, withFinanceDraftAuthority } from './access.js'
import { checkPolicy } from '../policy.js'
import { draftFailure } from './errors.js'
import { queryFinanceDraftEvidence } from './evidence-directory.js'
import { financeDraftCalculation, financeDraftParties, financeDraftReferenceKey, acceptFinanceDraftSources } from './content.js'
import { validateFinanceDraftFiles, openFinanceDraftFile, readFinanceDraftFileMetadata, requireFinanceDraftFile,
  financeDraftFileSource } from './files.js'
import { fenceFinanceDraftReferences } from './fence.js'
import { financeDraftHash, lockFinanceDraftTeam, findFinanceDraftOperation, financeDraftReceipt,
  readFinanceDraftOperation, replayFinanceDraftOperation, financeDraftOperationScope } from './receipts.js'
import { FinanceEntityError, resolveFinanceEntityKey, type FinanceEntityRef } from '../finance-entities/scope.js'

export type FinanceDraftDeps = { prisma: PrismaClient; fileService: FileService; crmEndpoint: string
  clients: Pick<ReturnType<typeof createFinanceClientService>, 'resolve'> }
export const createFinanceDraftService = (deps: FinanceDraftDeps) => {
  const scopeFor = (actor: AuthorizedActionContext) => ({ organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId! })
  const resolveDraftEntity = async (
    db: Prisma.TransactionClient | PrismaClient,
    actor: AuthorizedActionContext,
    entityRef?: FinanceEntityRef,
  ) => {
    try {
      return await resolveFinanceEntityKey(db, scopeFor(actor), entityRef?.entityId ?? entityRef?.entityKey)
    } catch (error) {
      if (error instanceof FinanceEntityError) draftFailure(404, 'FINANCE_ENTITY_NOT_FOUND')
      throw error
    }
  }
  const load = (db: Pick<PrismaClient, 'financeDraft'>, actor: AuthorizedActionContext, id: string, entityKey: string) =>
    db.financeDraft.findFirst({ where: { ...scopeFor(actor), id, entityKey } })
  const assertOperationMatchesEntity = async (
    db: Pick<PrismaClient, 'financeDraft'>,
    actor: AuthorizedActionContext,
    operation: FinanceDraftOperation,
    entityKey: string,
  ): Promise<boolean> => {
    const owned = await db.financeDraft.findFirst({
      where: { ...scopeFor(actor), id: operation.draftId, entityKey },
      select: { id: true },
    })
    return Boolean(owned)
  }
  const record = async (row: FinanceDraft) => {
    const operation = await deps.prisma.financeDraftOperation.findUnique({ where: { id: row.lastReceiptId } })
    if (!operation) draftFailure(409, 'FINANCE_DRAFT_OPERATION_UNRESOLVED')
    return FinanceDraftRecordSchema.parse({ id: row.id, organizationId: row.organizationId, teamId: row.teamId,
      revision: row.revision, content: row.content, preview: row.preview, validation: row.validation,
      referenceObservations: row.referenceObservations,
      createdAt: row.createdAt.toISOString(), savedAt: row.savedAt.toISOString(),
      deletedAt: row.deletedAt?.toISOString() ?? null,
      lastSavedReceipt: await financeDraftReceipt(deps.prisma, operation!) })
  }
  const current = async (actor: AuthorizedActionContext, id: string, entityKey: string) => {
    const row = await load(deps.prisma, actor, id, entityKey)
    if (!row) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
    if (row!.deletedAt) draftFailure(410, 'FINANCE_DRAFT_GONE', { draftId: row!.id, revision: row!.revision,
      deletedAt: row!.deletedAt.toISOString() })
    return row!
  }
  const requireLinkedFile = async (
    actor: AuthorizedActionContext, id: string, attachmentId: string, entityKey: string,
  ) => {
    const row = await current(actor, id, entityKey)
    const content = FinanceDraftContentSchema.parse(row.content)
    if (!content.evidence.some(file => file.attachmentId === attachmentId))
      draftFailure(404, 'FINANCE_DRAFT_FILE_NOT_FOUND')
  }
  const mutateAttempt = async (actor: AuthorizedActionContext, input: FinanceDraftWrite | FinanceDraftDelete,
    deleting: boolean, action: PolicyAction, entityRef?: FinanceEntityRef) => {
    // Always resolve and bind one entity BEFORE any lookup or idempotency replay.
    const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
    const hash = financeDraftHash({ action: deleting ? 'delete' : 'write', body: input })
    const priorOperation = await readFinanceDraftOperation(deps.prisma, actor, input.key)
    await requireFinanceDraftAccess(deps.prisma, actor, action)
    if (priorOperation) {
      if (!await assertOperationMatchesEntity(deps.prisma, actor, priorOperation, resolvedEntity.entityKey)) {
        draftFailure(409, 'FINANCE_DRAFT_KEY_CONFLICT')
      }
      const replay = await replayFinanceDraftOperation(deps.prisma, priorOperation, hash)
      await requireFinanceDraftAccess(deps.prisma, actor, action)
      return replay
    }
    const previous = await load(deps.prisma, actor, input.draftId, resolvedEntity.entityKey)
    await requireFinanceDraftAccess(deps.prisma, actor, action)
    if (previous?.deletedAt) draftFailure(410, 'FINANCE_DRAFT_GONE', { revision: previous.revision })
    if ((previous?.revision ?? 0) !== input.expectedRevision)
      draftFailure(409, 'FINANCE_DRAFT_REVISION_CONFLICT', { revision: previous?.revision ?? null })
    if (deleting && !previous) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
    if (!previous) {
      const otherEntityRow = await deps.prisma.financeDraft.findFirst({
        where: { ...scopeFor(actor), id: input.draftId },
        select: { id: true },
      })
      if (otherEntityRow) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
    }
    const content = 'content' in input ? structuredClone(input.content) : null
    const resolutions = new Map<string, FinanceClientResolution>()
    if (content) {
      for (const party of financeDraftParties(content)) {
        const key = financeDraftReferenceKey(party.reference)
        const resolved = resolutions.get(key) ?? await deps.clients.resolve(actor, party.reference)
        if (resolved.client.role !== party.role) draftFailure(400, 'FINANCE_DRAFT_PARTY_ROLE_MISMATCH')
        resolutions.set(key, resolved)
      }
      acceptFinanceDraftSources(content,
        previous ? FinanceDraftContentSchema.parse(previous.content) : null, resolutions)
      await validateFinanceDraftFiles(deps.prisma, actor, content)
    }
    const calculated = content ? financeDraftCalculation(content) : null
    const referenceObservations = Array.from(resolutions.values()).map(({ client, provenance }) => ({
      reference: client.reference, role: client.role, authorityVersion: provenance.authorityVersion,
      schemaVersion: client.schemaVersion, recordVersion: client.recordVersion, observedAt: provenance.observedAt,
    }))
    return deps.prisma.$transaction(async tx => {
      if (content) await fenceFinanceDraftReferences(tx, canonicalFinanceCrmEndpoint(deps.crmEndpoint),
        Array.from(resolutions.values()))
      await lockFinanceDraftTeam(tx, actor.tenant.organizationId, actor.tenant.teamId!)
      actor = await requireFinanceDraftAccess(tx, actor, action)
      const txEntity = await resolveDraftEntity(tx, actor, entityRef)
      if (txEntity.entityKey !== resolvedEntity.entityKey) draftFailure(404, 'FINANCE_ENTITY_NOT_FOUND')
      const existing = await findFinanceDraftOperation(tx, actor, input.key)
      if (existing) {
        if (!await assertOperationMatchesEntity(tx, actor, existing, txEntity.entityKey)) {
          draftFailure(409, 'FINANCE_DRAFT_KEY_CONFLICT')
        }
        const replay = await replayFinanceDraftOperation(tx, existing, hash)
        await requireFinanceDraftAccess(tx, actor, action)
        return replay
      }
      const row = await load(tx, actor, input.draftId, txEntity.entityKey)
      if (row?.deletedAt) draftFailure(410, 'FINANCE_DRAFT_GONE', { revision: row.revision })
      if ((row?.revision ?? 0) !== input.expectedRevision)
        draftFailure(409, 'FINANCE_DRAFT_REVISION_CONFLICT', { revision: row?.revision ?? null })
      if (!row) {
        const otherEntityRow = await tx.financeDraft.findFirst({
          where: { ...scopeFor(actor), id: input.draftId },
          select: { id: true },
        })
        if (otherEntityRow) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
      }
      if (deleting && await tx.financeDraftOperation.count({ where: { draftId: input.draftId,
        outcome: { notIn: ['committed', 'not_applied'] } } })) draftFailure(409, 'FINANCE_DRAFT_EFFECT_UNRESOLVED')
      // Recheck actor/policy/file access immediately before the write, after source I/O and lock waits.
      actor = await requireFinanceDraftAccess(tx, actor, action)
      if (content) await validateFinanceDraftFiles(deps.prisma, actor, content)
      const revision = input.expectedRevision + 1
      const operationId = randomUUID()
      const [clock] = await tx.$queryRaw<Array<{ at: Date }>>(Prisma.sql`SELECT clock_timestamp()::timestamp(3) AS at`)
      const at = clock!.at
      const billTo = content?.billTo.reference
      const data = { revision, savedAt: at, lastReceiptId: operationId,
        ...(deleting ? { deletedAt: at } : { content: content as Prisma.InputJsonValue,
          preview: calculated!.preview ? calculated!.preview as unknown as Prisma.InputJsonValue : Prisma.DbNull,
          validation: calculated!.validation as Prisma.InputJsonValue,
          referenceObservations,
          authorityBindingId: billTo!.authorityBindingId, nativeObjectId: billTo!.nativeObjectId,
          nativeRecordId: billTo!.nativeRecordId }) }
      if (row) await tx.financeDraft.update({ where: { id: row.id }, data })
      else await tx.financeDraft.create({ data: { id: input.draftId, ...scopeFor(actor),
        entityKey: txEntity.entityKey, entityId: txEntity.entityId,
        ...data, createdAt: at, content: content as Prisma.InputJsonValue,
        validation: calculated!.validation, referenceObservations,
        authorityBindingId: billTo!.authorityBindingId, nativeObjectId: billTo!.nativeObjectId,
        nativeRecordId: billTo!.nativeRecordId } })
      const operation = await tx.financeDraftOperation.create({ data: { id: operationId,
        ...financeDraftOperationScope(actor, input.key), actorSubject: actor.actionContext.uoaIdentity?.subject ?? null,
        contractVersion: 1, inputHash: hash, draftId: input.draftId, revision,
        action: deleting ? 'delete' : row ? 'save' : 'create', outcome: 'committed', committedAt: at } })
      const eventContent = deleting ? { deleted: true } : { content, referenceObservations, ...calculated }
      const event = await tx.financeDraftEvent.create({ data: { id: randomUUID(), ...scopeFor(actor),
        draftId: input.draftId,
        operationId, contractVersion: 1, kind: 'draft.' + operation.action, revision,
        content: eventContent as Prisma.InputJsonValue, contentHash: financeDraftHash(eventContent),
        effectiveAt: at, knownAt: at } })
      await writeAuditEntryInTransaction(tx, { ...scopeFor(actor), actorType: 'user', actorId: actor.actor.actorId,
        action: deleting ? 'finance.draft.deleted' : row ? 'finance.draft.saved' : 'finance.draft.created',
        resourceType: 'finance_draft', resourceId: input.draftId, outcome: 'success',
        requestId: actor.actionContext.requestId, metadata: { contractVersion: 1, operationId, revision,
          entityKey: txEntity.entityKey,
          eventSequence: event.sequence.toString(), inputHash: hash, contentHash: event.contentHash,
          ...pairedFinanceAuditMetadata(actor) } })
      const receipt = await financeDraftReceipt(tx, operation)
      await requireFinanceDraftAccess(tx, actor, action)
      return { receipt, replayed: false }
    })
  }
  const mutate = async (source: AuthorizedActionContext, raw: FinanceDraftWrite | FinanceDraftDelete,
    deleting: boolean, entityRef?: FinanceEntityRef) => {
    const input = deleting ? FinanceDraftDeleteSchema.parse(raw) : FinanceDraftWriteSchema.parse(raw)
    const action = deleting ? 'revoke' : input.expectedRevision === 0 ? 'create' : 'edit'
    return withFinanceDraftAuthority(deps.prisma, source, action, async actor => {
      try { return await mutateAttempt(actor, input, deleting, action, entityRef) }
      catch (error) {
        // A competing exact attempt may have committed after preflight or source/fence failure.
        await requireFinanceDraftAccess(deps.prisma, actor, action)
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        const operation = await readFinanceDraftOperation(deps.prisma, actor, input.key)
        await requireFinanceDraftAccess(deps.prisma, actor, action)
        if (operation && await assertOperationMatchesEntity(deps.prisma, actor, operation, resolvedEntity.entityKey)) {
          return replayFinanceDraftOperation(deps.prisma, operation,
            financeDraftHash({ action: deleting ? 'delete' : 'write', body: input }))
        }
        throw error
      }
    })
  }
  return {
    evidence: (source: AuthorizedActionContext, input: FinanceDraftEvidenceQuery) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', actor => queryFinanceDraftEvidence(deps.prisma, actor, input)),
    async evidenceFile(source: AuthorizedActionContext, expectedSource: FinanceDraftEvidenceSource,
      attachmentId: string) {
      const holder = FinanceDraftEvidenceSourceSchema.parse(expectedSource)
      let opened: Awaited<ReturnType<typeof openFinanceDraftFile>> | undefined
      try {
        return await withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
          opened = await openFinanceDraftFile(deps.prisma, deps.fileService, actor, attachmentId, holder)
          const file = opened
          return { ...file, recheck: async () => {
            await requireFinanceDraftAccess(deps.prisma, actor)
            await file.recheck()
          } }
        })
      } catch (error) { opened?.stream.destroy(); throw error }
    },
    fileSource: (source: AuthorizedActionContext, id: string, attachmentId: string, entityRef?: FinanceEntityRef) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        await requireLinkedFile(actor, id, attachmentId, resolvedEntity.entityKey)
        const file = await requireFinanceDraftFile(deps.prisma, actor, attachmentId)
        return FinanceDraftEvidenceSourceSchema.parse(financeDraftFileSource(file))
      }),
    capabilities: (source: AuthorizedActionContext) => withFinanceDraftAuthority(deps.prisma, source, 'view',
      async actor => {
        const policyActor = financeDraftPolicyActor(actor)
        const [create, edit, revoke] = await Promise.all((['create', 'edit', 'revoke'] as const).map(action =>
          checkPolicy(deps.prisma, policyActor, 'finance_draft', action)))
        return FinanceDraftCapabilitiesSchema.parse({ contractVersion: 1, ...scopeFor(actor),
          actions: { create: create!.allowed, edit: edit!.allowed, revoke: revoke!.allowed } })
      }),
    list: (source: AuthorizedActionContext, raw: FinanceDraftInventoryQuery, entityRef?: FinanceEntityRef) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
        const query = FinanceDraftInventoryQuerySchema.parse(raw)
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        const rows = await deps.prisma.financeDraft.findMany({ where: { ...scopeFor(actor), deletedAt: null,
          entityKey: resolvedEntity.entityKey,
          ...(query.afterId ? { id: { gt: query.afterId } } : {}),
          ...(query.authorityBindingId ? { authorityBindingId: query.authorityBindingId,
            nativeObjectId: query.nativeObjectId, nativeRecordId: query.nativeRecordId } : {}) },
        orderBy: { id: 'asc' }, take: query.limit + 1 })
        const page = rows.slice(0, query.limit)
        const drafts = await Promise.all(page.map(async row => {
          const { content, ...summary } = await record(row)
          return { ...summary, billTo: content.billTo }
        }))
        return FinanceDraftInventorySchema.parse({ drafts,
          nextAfterId: rows.length > query.limit ? page.at(-1)!.id : null,
          coverage: rows.length > query.limit ? 'page' : 'exhausted', financialMeaning: 'draft_intent_only' })
      }),
    get: (source: AuthorizedActionContext, id: string, entityRef?: FinanceEntityRef) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        const row = await load(deps.prisma, actor, id, resolvedEntity.entityKey)
        if (!row) draftFailure(404, 'FINANCE_DRAFT_NOT_FOUND')
        if (row!.deletedAt) draftFailure(410, 'FINANCE_DRAFT_GONE', { draftId: row!.id, revision: row!.revision,
          deletedAt: row!.deletedAt.toISOString() })
        return record(row!)
      }),
    save: (actor: AuthorizedActionContext, input: FinanceDraftWrite, entityRef?: FinanceEntityRef) =>
      mutate(actor, input, false, entityRef),
    delete: (actor: AuthorizedActionContext, input: FinanceDraftDelete, entityRef?: FinanceEntityRef) =>
      mutate(actor, input, true, entityRef),
    receipt: (source: AuthorizedActionContext, key: string, entityRef?: FinanceEntityRef) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        const operation = await readFinanceDraftOperation(deps.prisma, actor, key)
        await requireFinanceDraftAccess(deps.prisma, actor)
        if (!operation || !await assertOperationMatchesEntity(
          deps.prisma, actor, operation, resolvedEntity.entityKey,
        )) {
          return { receipt: null }
        }
        return { receipt: await financeDraftReceipt(deps.prisma, operation) }
      }),
    fileMetadata: (source: AuthorizedActionContext, id: string, attachmentId: string, entityRef?: FinanceEntityRef) =>
      withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
        const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
        await requireLinkedFile(actor, id, attachmentId, resolvedEntity.entityKey)
        return readFinanceDraftFileMetadata(deps.prisma, actor, attachmentId)
      }),
    async file(source: AuthorizedActionContext, id: string, attachmentId: string, entityRef?: FinanceEntityRef) {
      let opened: Awaited<ReturnType<typeof openFinanceDraftFile>> | undefined
      try {
        return await withFinanceDraftAuthority(deps.prisma, source, 'view', async actor => {
          const resolvedEntity = await resolveDraftEntity(deps.prisma, actor, entityRef)
          await requireLinkedFile(actor, id, attachmentId, resolvedEntity.entityKey)
          opened = await openFinanceDraftFile(deps.prisma, deps.fileService, actor, attachmentId)
          const file = opened
          return { ...file, recheck: async () => {
            await requireLinkedFile(actor, id, attachmentId, resolvedEntity.entityKey)
            await file.recheck()
            await requireFinanceDraftAccess(deps.prisma, actor)
          } }
        })
      } catch (error) { opened?.stream.destroy(); throw error }
    },
  }
}
