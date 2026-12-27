import type { AgentAccessScope, ApprovalRequest, Prisma, PrismaClient } from '@prisma/client'
import { hashJsonValue } from '@nessie/runtime'
import { FINANCE_PROPOSAL_APPROVAL_ACTIONS, type FinanceProposalApprovalAction, type AuthorizedActionContext }
  from '@nessie/schemas'
import { z } from 'zod'

import { createApprovalRequestOnce } from './approvals.js'
import { FinanceCashError } from './finance-cash/values.js'
import { financeBookProposalFilter, financeBookScope } from './finance-entities/scope.js'
import { FinanceNativeAccessError, prepareFinanceNativeAccess, type FinanceNativeRequirement,
  type PreparedFinanceNativeAccess } from './finance-native-access.js'

export type FinanceProposalDb = PrismaClient | Prisma.TransactionClient
type Scope = { organizationId: string; teamId: string }
/** `entityKey` is the business a proposal was filed for. Only a domain that `followsBook` is given one. */
export type FinanceProposalScope = Scope & { entityKey?: string }
type Decision = 'approved' | 'declined' | 'cancelled'
type Status = 'pending' | 'completed' | 'declined' | 'cancelled' | 'expired' | 'dispatching' | 'delivery_unknown'
export type FinanceProposalGrantCheck = (credentialId: string) => Promise<void>

export type FinanceProposalDecisionAdmission = {
  check: (tx: Prisma.TransactionClient) => Promise<void>
  record: (tx: Prisma.TransactionClient) => Promise<void>
  note?: string
}

export type FinanceProposalCommit<Receipt> = {
  /** The business whose books take the effect. Absent for a proposal filed before its business was kept. */
  entity?: { entityKey: string }
  /** Inside the canonical effect transaction, after locking its selected-team and action authority. */
  check: (tx: Prisma.TransactionClient, replaying: boolean) => Promise<void>
  /** In that same transaction, after the effect has its permanent receipt. */
  complete: (tx: Prisma.TransactionClient, receipt: Receipt) => Promise<void>
  /** Irreversible transport: call in its final admitted transaction, after check and before provider I/O. */
  dispatch?: (tx: Prisma.TransactionClient) => Promise<void>
  /** The original transport did not yield observed acceptance. This never reopens cancellation or retry. */
  unknown?: (tx: Prisma.TransactionClient) => Promise<void>
}

export type FinanceProposalAction<Command, Review, Receipt> = {
  action: FinanceProposalApprovalAction
  reason: string
  command: z.ZodType<Command>
  review: z.ZodType<Review>
  receipt: z.ZodType<Receipt>
  view: FinanceNativeRequirement & { action: 'view' }
  additionalViews?: readonly (FinanceNativeRequirement & { action: 'view' })[]
  extraProgramScopes?: AgentAccessScope[]
  /** The effect lands in the books of one business, fixed as the default one when the proposal is filed.
   *  Domains whose command names its own ledger or connection are already bound and leave this out. */
  followsBook?: true
  staleDispatchMs?: number
  humanConfirmation?: z.ZodTypeAny
  normalize: (command: Command) => Command
  /** Commands that carry their own canonical operation key keep it through approval. */
  keyOf?: (command: Command) => string
  /** Review live source evidence before filing a new proposal, without holding effect locks. */
  verifyOpen?: (actor: AuthorizedActionContext, command: Command) => Promise<void>
  verifyRead?: (db: FinanceProposalDb, actor: AuthorizedActionContext, command: Command) => Promise<unknown>
  readReview: (db: FinanceProposalDb, scope: FinanceProposalScope, command: Command,
    actor: AuthorizedActionContext) => Promise<Review>
  lockReview: (tx: Prisma.TransactionClient, scope: FinanceProposalScope, command: Command) => Promise<void>
  apply: (db: PrismaClient, human: AuthorizedActionContext, key: string, command: Command,
    approval: FinanceProposalCommit<Receipt>, humanConfirmation?: unknown) => Promise<unknown>
}

const scopeOf = ({ organizationId, teamId }: AuthorizedActionContext['tenant']): Scope => {
  if (!teamId) throw new FinanceNativeAccessError('scope_not_found')
  return { organizationId, teamId }
}

async function granted(db: FinanceProposalDb, actor: AuthorizedActionContext, credentialId: string,
  extraScopes: AgentAccessScope[], write = true) {
  const { organizationId, teamId } = scopeOf(actor.tenant)
  const credential = await db.agentAccessCredential.findFirst({ where: {
    id: credentialId, userId: actor.actor.actorId, revokedAt: null, expiresAt: { gt: new Date() },
    scopes: { hasEvery: ['finance_read', ...(write ? ['finance_write' as const] : []), ...extraScopes] },
    NOT: { blockedOrgIds: { has: organizationId } },
    OR: [{ allTeams: true, reachedOrgIds: { has: organizationId } }, { organizationId, teamId },
      { organizationId, teams: { some: { teamId } } }],
  }, select: { tokenVersion: true, resourceTeamId: true, user: { select: { tokenVersion: true } } } })
  const teamReferences = [teamId, actor.actionContext.uoaIdentity?.teamId]
  if (!credential || credential.tokenVersion !== credential.user.tokenVersion
    || credential.resourceTeamId && !teamReferences.includes(credential.resourceTeamId))
    throw new FinanceNativeAccessError('authority_denied')
}

async function lockGrant(tx: Prisma.TransactionClient, credentialId: string, teamId: string) {
  await tx.$queryRaw`SELECT id FROM agent_access_credentials WHERE id = ${credentialId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT team_id FROM agent_access_credential_teams
    WHERE credential_id = ${credentialId}::uuid AND team_id = ${teamId}::uuid FOR SHARE`
}

const stateOf = (row: ApprovalRequest, hasReceipt: boolean, staleDispatchMs?: number): Status => {
  if (row.status === 'approved' && row.effectCompletedAt && hasReceipt) return 'completed'
  if (staleDispatchMs && row.status === 'approved' && row.proofConsumedAt && !hasReceipt) {
    if (row.resolution === 'delivery_unknown') return 'delivery_unknown'
    if (row.resolution === 'dispatching') return Date.now() - row.proofConsumedAt.getTime() > staleDispatchMs
      ? 'delivery_unknown' : 'dispatching'
  }
  if (row.status === 'rejected') return row.resolution === 'cancelled' ? 'cancelled' : 'declined'
  if (row.status === 'expired' || row.expiresAt.getTime() <= Date.now()) return 'expired'
  if (row.status !== 'pending') throw new FinanceCashError('conflict')
  return 'pending'
}

/** A proposal owns a decision and immutable receipt. The domain owns all economic rules and effects. */
export function createFinanceProposalService<Command extends Prisma.InputJsonObject,
  Review extends Prisma.InputJsonObject,
  Receipt extends Prisma.InputJsonObject>(domain: FinanceProposalAction<Command, Review, Receipt>) {
  const views = [domain.view, ...(domain.additionalViews ?? [])]
  const prepareViews = async (db: PrismaClient, actor: AuthorizedActionContext) => {
    const accesses: PreparedFinanceNativeAccess[] = []
    for (const view of views) accesses.push(await prepareFinanceNativeAccess(db, actor, view))
    return {
      lockForCommit: async (tx: Prisma.TransactionClient) => {
        for (const access of accesses) await access.lockForCommit(tx)
      },
      consume: async (tx: Prisma.TransactionClient) => {
        for (const access of accesses) await access.consume(tx)
      },
      recheckDelivery: async () => {
        for (const access of accesses) await access.recheckDelivery(db)
      },
    }
  }
  const requireProgramGrant = (db: FinanceProposalDb, actor: AuthorizedActionContext, credentialId: string) =>
    granted(db, actor, credentialId, domain.extraProgramScopes ?? [])
  const requireReadGrant = async (db: FinanceProposalDb, actor: AuthorizedActionContext) => {
    const credentialId = actor.actionContext.agentCredentialId
    if (credentialId && domain.extraProgramScopes?.length)
      await granted(db, actor, credentialId, domain.extraProgramScopes, false)
  }
  const intent = z.object({ command: domain.command, review: domain.review }).strict()
  const stored = z.object({
    intent, receipt: domain.receipt.nullable(), entityKey: z.string().min(1).optional(),
    confirmationHash: z.string().optional(),
  }).strict()
  const own = (actor: AuthorizedActionContext) => {
    const agentAccessCredentialId = actor.actionContext.agentCredentialId
    return { ...scopeOf(actor.tenant), action: domain.action, requiredApproverUserId: actor.actor.actorId,
      ...(agentAccessCredentialId ? { agentAccessCredentialId } : {}) }
  }
  const find = async (db: FinanceProposalDb, actor: AuthorizedActionContext, id: string) => {
    const row = await db.approvalRequest.findFirst({ where: { ...own(actor), id } })
    if (!row) throw new FinanceCashError('not_found')
    return row
  }
  const readStored = (row: ApprovalRequest) => {
    const content = stored.parse(row.resumeState) as {
      intent: { command: Command; review: Review }; receipt: Receipt | null; entityKey?: string
      confirmationHash?: string
    }
    if (!row.argsHash || row.argsHash !== hashJsonValue(content.intent) || !row.teamId || !row.toolCallId
      || !row.requiredApproverUserId)
      throw new FinanceCashError('conflict')
    return { ...content, teamId: row.teamId, key: row.toolCallId, intentHash: row.argsHash,
      approverId: row.requiredApproverUserId }
  }
  const project = (row: ApprovalRequest) => {
    const body = readStored(row)
    return { id: row.id, key: body.key, operation: domain.action,
      organizationId: row.organizationId, teamId: body.teamId, approverId: body.approverId,
      intentHash: body.intentHash, expiresAt: row.expiresAt.toISOString(), review: body.intent.review,
      receipt: body.receipt, status: stateOf(row, Boolean(body.receipt), domain.staleDispatchMs) }
  }
  const readFor = async <T>(db: PrismaClient, actor: AuthorizedActionContext, work: () => Promise<T>) => {
    const access = await prepareViews(db, actor)
    try { return await work() }
    finally { await access.recheckDelivery() }
  }
  const verifyRead = async (db: FinanceProposalDb, actor: AuthorizedActionContext, id: string) => {
    if (domain.verifyRead) await domain.verifyRead(db, actor, readStored(await find(db, actor, id)).intent.command)
  }
  const read = (db: PrismaClient, actor: AuthorizedActionContext, id: string) =>
    readFor(db, actor, async () => {
      await requireReadGrant(db, actor)
      const row = await find(db, actor, id)
      await domain.verifyRead?.(db, actor, readStored(row).intent.command)
      return project(row)
    })
  /** `book` narrows the page to one business, resolved only after the Finance access check has passed. */
  const list = (db: PrismaClient, actor: AuthorizedActionContext,
    filter: Prisma.ApprovalRequestWhereInput['resumeState'], book?: { entityRef?: string }) =>
    readFor(db, actor, async () => {
      const inBook = book && await financeBookProposalFilter(db, actor.tenant, book.entityRef)
      // Each program's pending requests are capped, so the business is matched on the parsed rows.
      const pending = await db.approvalRequest.findMany({ where: { ...own(actor), status: 'pending',
        expiresAt: { gt: new Date() }, resumeState: filter },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: inBook ? undefined : 25 })
      const rows = inBook ? pending.filter(row => inBook(readStored(row).entityKey)).slice(0, 25) : pending
      for (const row of rows) await domain.verifyRead?.(db, actor, readStored(row).intent.command)
      return rows.map(project)
    })

  const open = (db: PrismaClient, actor: AuthorizedActionContext, operationKey: string, input: Command) =>
    readFor(db, actor, async () => {
      const credentialId = actor.actionContext.agentCredentialId
      if (!credentialId) throw new FinanceNativeAccessError('authority_denied')
      await requireProgramGrant(db, actor, credentialId)
      const team = scopeOf(actor.tenant)
      const key = operationKey.toLowerCase()
      const command = domain.command.parse(domain.normalize(domain.command.parse(input)))
      if (domain.keyOf && domain.keyOf(command) !== key) throw new FinanceCashError('conflict')
      const previous = async (source: FinanceProposalDb) => {
        const row = await source.approvalRequest.findFirst({ where: { ...own(actor),
          action: { in: [...FINANCE_PROPOSAL_APPROVAL_ACTIONS] }, toolCallId: key } })
        if (row && (row.action !== domain.action
          || hashJsonValue(readStored(row).intent.command) !== hashJsonValue(command)))
          throw new FinanceCashError('conflict')
        return row
      }
      const prior = await previous(db)
      if (prior) {
        await domain.verifyRead?.(db, actor, command)
        return project(prior)
      }
      const inspect = await prepareViews(db, actor)
      await domain.verifyOpen?.(actor, command)
      const scope: FinanceProposalScope = domain.followsBook ? await financeBookScope(db, team) : team
      const review = domain.review.parse(await domain.readReview(db, scope, command, actor))
      const content = { command, review }
      const opened = await createApprovalRequestOnce(db, {
        actorContext: actor, teamId: scope.teamId, channelId: null,
        requester: { agentAccessCredentialId: credentialId, requiredApproverUserId: actor.actor.actorId },
        action: domain.action, reason: domain.reason, toolCallId: key, argsHash: hashJsonValue(content),
        resumeState: { intent: content, receipt: null, ...(scope.entityKey && { entityKey: scope.entityKey }) },
        lockKey: 'finance-proposal:' + credentialId,
        matches: () => false, findExisting: previous, pendingActions: FINANCE_PROPOSAL_APPROVAL_ACTIONS,
        prepare: async tx => {
          await domain.lockReview(tx, scope, command)
          await inspect.lockForCommit(tx)
          await lockGrant(tx, credentialId, scope.teamId)
          await requireProgramGrant(tx, actor, credentialId)
          await inspect.consume(tx)
          if (hashJsonValue(await domain.readReview(tx, scope, command, actor)) !== hashJsonValue(review))
            throw new FinanceCashError('conflict')
        },
      })
      return project(await find(db, actor, opened.approval.id))
    })

  const decide = (db: PrismaClient, actor: AuthorizedActionContext, id: string, decision: Decision,
    intentHash?: string, checkOriginalGrant?: FinanceProposalGrantCheck, humanConfirmation?: unknown,
    admission?: FinanceProposalDecisionAdmission) =>
    readFor(db, actor, async () => {
      const program = actor.actionContext.agentCredentialId
      if (Boolean(program) !== (decision === 'cancelled') || actor.actor.actorType !== 'user'
        || actor.actionContext.agentId || actor.actionContext.toolId)
        throw new FinanceNativeAccessError('authority_denied')
      if (program) await requireProgramGrant(db, actor, program)
      const row = await find(db, actor, id)
      await domain.verifyRead?.(db, actor, readStored(row).intent.command)
      const initial = project(row)
      if (decision !== 'cancelled' && intentHash !== initial.intentHash) throw new FinanceCashError('conflict')
      const confirmation = decision === 'approved' ? domain.humanConfirmation?.safeParse(humanConfirmation) : undefined
      if (humanConfirmation !== undefined && !confirmation?.success) throw new FinanceCashError('invalid')
      const confirmationHash = confirmation?.success ? hashJsonValue(confirmation.data) : undefined
      const desired = decision === 'approved' ? 'completed' : decision
      if (initial.status === desired) {
        if (confirmationHash && readStored(row).confirmationHash !== confirmationHash)
          throw new FinanceCashError('conflict')
        return initial
      }
      if (decision === 'approved' && (initial.status === 'dispatching' || initial.status === 'delivery_unknown'))
        return initial
      if (initial.status !== 'pending') throw new FinanceCashError('conflict')
      if (confirmation?.success === false) throw new FinanceCashError('invalid')
      const inspect = await prepareViews(db, actor)
      const pending = (now: Date) => ({ id, status: 'pending' as const, expiresAt: { gt: now },
        argsHash: initial.intentHash })
      const dispatch = { id, status: 'approved' as const, argsHash: initial.intentHash,
        effectCompletedAt: null, resolution: { in: ['dispatching', 'delivery_unknown'] } }
      if (decision !== 'approved') {
        await db.$transaction(async tx => {
          await inspect.lockForCommit(tx)
          if (program) { await lockGrant(tx, program, initial.teamId); await requireProgramGrant(tx, actor, program) }
          await inspect.consume(tx)
          await admission?.check(tx)
          const now = new Date()
          const { count } = await tx.approvalRequest.updateMany({ where: pending(now), data: {
            status: 'rejected', resolution: decision, resolverId: program ?? actor.actor.actorId, resolvedAt: now,
            ...(admission?.note === undefined ? {} : { resolutionNote: admission.note }),
          } })
          if (count) await admission?.record(tx)
          if (!count && project(await find(tx, actor, id)).status !== desired) throw new FinanceCashError('conflict')
        })
      } else {
        const credentialId = row.agentAccessCredentialId
        if (!credentialId || !checkOriginalGrant) throw new FinanceNativeAccessError('authority_denied')
        await checkOriginalGrant(credentialId)
        const { intent: content, entityKey } = readStored(row)
        const entity = entityKey === undefined ? undefined : { entityKey }
        const scope: FinanceProposalScope = { ...scopeOf(actor.tenant), ...entity }
        const operationKey = domain.keyOf?.(content.command) ?? id
        await domain.apply(db, actor, operationKey, content.command, {
          entity,
          check: async (tx, replaying) => {
            // Revocation can also retire pending approvals. Lock the original grant before the approval row.
            await inspect.lockForCommit(tx)
            await lockGrant(tx, credentialId, initial.teamId)
            await requireProgramGrant(tx, actor, credentialId)
            await inspect.consume(tx)
            await tx.$queryRaw`SELECT id FROM approval_requests WHERE id = ${id}::uuid FOR UPDATE`
            const current = project(await find(tx, actor, id))
            if (current.intentHash !== initial.intentHash) throw new FinanceCashError('conflict')
            if (replaying && current.status === 'completed') return
            if (replaying || current.status !== 'pending') throw new FinanceCashError('conflict')
            await admission?.check(tx)
            const review = await domain.readReview(tx, scope, content.command, actor)
            if (hashJsonValue(review) !== hashJsonValue(content.review)) throw new FinanceCashError('conflict')
          },
          complete: async (tx, output) => {
            const now = new Date()
            const { count } = await tx.approvalRequest.updateMany({
              where: domain.staleDispatchMs ? dispatch : pending(now), data: {
                status: 'approved', resolution: decision, resolverId: actor.actor.actorId, effectCompletedAt: now,
                ...(admission?.note === undefined ? {} : { resolutionNote: admission.note }),
                ...(domain.staleDispatchMs ? {} : { resolvedAt: now, proofConsumedAt: now }),
                resumeState: { intent: content, receipt: domain.receipt.parse(output), ...entity,
                  ...(confirmationHash ? { confirmationHash } : {}) },
              },
            })
            if (count !== 1) throw new FinanceCashError('conflict')
            if (!domain.staleDispatchMs) await admission?.record(tx)
          },
          ...(domain.staleDispatchMs ? {
            dispatch: async (tx: Prisma.TransactionClient) => {
              const now = new Date()
              const { count } = await tx.approvalRequest.updateMany({ where: pending(now), data: {
                status: 'approved', resolution: 'dispatching', resolverId: actor.actor.actorId,
                resolvedAt: now, proofConsumedAt: now,
              } })
              if (count !== 1) throw new FinanceCashError('conflict')
              await admission?.record(tx)
            },
            unknown: async (tx: Prisma.TransactionClient) => {
              await tx.approvalRequest.updateMany({ where: dispatch, data: { resolution: 'delivery_unknown' } })
            },
          } : {}),
        }, confirmation?.data)
      }
      return project(await find(db, actor, id))
    })

  return { open, read, list, view: domain.view, views, requireReadGrant, verifyRead,
    decide: (db: PrismaClient, human: AuthorizedActionContext, id: string, decision: Exclude<Decision, 'cancelled'>,
      intentHash: string, checkOriginalGrant: FinanceProposalGrantCheck, humanConfirmation?: unknown,
      admission?: FinanceProposalDecisionAdmission) =>
      decide(db, human, id, decision, intentHash, checkOriginalGrant, humanConfirmation, admission),
    cancel: (db: PrismaClient, paired: AuthorizedActionContext, id: string) => decide(db, paired, id, 'cancelled'),
  }
}
