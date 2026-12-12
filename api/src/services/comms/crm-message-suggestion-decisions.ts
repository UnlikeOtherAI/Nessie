import { Prisma, type CommsCrmMessageSuggestion, type PrismaClient } from '@prisma/client'
import { ClientProfileMappingSchema, CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionDecisionResponseSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { z } from 'zod'

import { createSuggestionRecord, confirmSuggestionRecord, preflightSuggestionRecord, reconcileSuggestionRecord,
  restoreDefinitiveRefusal } from './crm-message-suggestion-actions.js'
import { competingPersonEmail, personSuggestionEmail, suggestionActionReason,
  suggestionAuthorityMatches, suggestionConversation,
  suggestionView, type SuggestionCrmService } from './crm-message-suggestions.js'
import { loadVisibleCustomerAuthority } from './customer-authority-access.js'

type Decision = z.infer<typeof CommsCrmSuggestionDecisionInputSchema>
type Result = z.infer<typeof CommsCrmSuggestionDecisionResponseSchema>
type Deps = { prisma: PrismaClient; crm: SuggestionCrmService;
  publish: (row: CommsCrmMessageSuggestion) => Promise<void> }

export class CrmSuggestionDecisionError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'CrmSuggestionDecisionError'
  }
}
const refuse = (status: number, code: string, message: string): never => {
  throw new CrmSuggestionDecisionError(status, code, message)
}

/** Reserve one email across message cards with a short DB-only transaction. */
const claimCreate = async (deps: Deps, row: CommsCrmMessageSuggestion,
  data: { displayName?: string; targetKind?: 'person' | 'business'; targetRecordId?: string }) => {
  const email = personSuggestionEmail(row)
  const claim = async (tx: Prisma.TransactionClient) => tx.commsCrmMessageSuggestion.updateMany({
    where: { id: row.id, status: 'open', continuation: null },
    data: { status: 'unknown', ...data },
  })
  if (!email) return claim(deps.prisma)
  return deps.prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(
      ${`comms-crm-person-email:${row.organizationId}:${row.teamId}:${row.authorityId}:${email}`}::text, 0))`)
    const competing = await competingPersonEmail(tx, row, email)
    if (competing) return refuse(409, 'CRM_EMAIL_CREATION_IN_PROGRESS',
      'This email is already being created from another message')
    return claim(tx)
  }, { timeout: 15000 })
}

const rowFor = async (deps: Deps, actor: AuthorizedActionContext, id: string) => {
  const row = await deps.prisma.commsCrmMessageSuggestion.findFirst({ where: {
    id, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
  } })
  const scope = row ? await suggestionConversation(deps.prisma, actor, row.conversationId) : null
  if (!row || !scope) {
    return refuse(404, 'NOT_FOUND', 'Suggestion not found')
  }
  if (!scope.access.permissions.canManage) return refuse(403, 'CRM_SUGGESTION_NOT_AUTHORIZED',
    'Manage access is required for this conversation')
  return row
}

const viewFor = async (deps: Deps, actor: AuthorizedActionContext,
  row: CommsCrmMessageSuggestion) => {
  const [configured, visible] = await Promise.all([
    deps.prisma.commsCrmAuthority.findUnique({ where: { organizationId_teamId: {
      organizationId: row.organizationId, teamId: row.teamId,
    } } }),
    loadVisibleCustomerAuthority(deps.prisma, actor, row.teamId),
  ])
  const scope = await suggestionConversation(deps.prisma, actor, row.conversationId)
  const canManage = Boolean(scope?.access.permissions.canManage)
  const reason = suggestionActionReason(row, configured, Boolean(visible) && canManage)
  return suggestionView(row, canManage && Boolean(visible)
    && !['needs_target', 'unsupported', 'crm_changed'].includes(reason ?? ''),
  reason, actor.actor.actorId, canManage)
}

export const decideCrmMessageSuggestion = async (deps: Deps, actor: AuthorizedActionContext,
  id: string, body: Decision, agentRunId?: string): Promise<Result> => {
  const row = await rowFor(deps, actor, id)
  if (row.status !== 'open') return refuse(409, 'CRM_SUGGESTION_DECIDED',
    'This suggestion has already been decided')
  if (body.action === 'always') return refuse(409, 'CRM_AUTO_CREATE_UNAVAILABLE',
    'Automatic CRM creation needs a revocable team authorization')
  if (body.action === 'cancel') {
    if (row.providerRecordId || row.continuation) return refuse(409, 'CRM_PARTIAL_CREATE',
      'A CRM confirmation or record is pending; review it before cancelling')
    const changed = await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: {
      id: row.id, status: 'open', providerRecordId: null, continuation: null,
    }, data: { status: 'cancelled', decidedByUserId: actor.actor.actorId,
      decidedAt: new Date() } })
    if (changed.count !== 1) return refuse(409, 'CRM_SUGGESTION_CHANGED',
      'This suggestion changed; review the latest card')
    const updated = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id } })
    await deps.publish(updated)
    return CommsCrmSuggestionDecisionResponseSchema.parse({ state: 'done',
      suggestion: await viewFor(deps, actor, updated) })
  }
  if (body.name && row.kind !== 'person') return refuse(400, 'CRM_SUGGESTION_NAME_NOT_APPLICABLE',
    'Only a person has an editable name')
  if (body.target && row.kind !== 'contact_point') return refuse(400,
    'CRM_SUGGESTION_TARGET_NOT_APPLICABLE', 'Only a contact detail needs a record target')
  if (row.kind === 'person' && row.sourceKind === 'cc'
    && (!body.name || body.name.toLowerCase() === row.sourceText?.toLowerCase())) {
    return refuse(400, 'CRM_SUGGESTION_NAME_REQUIRED', 'Enter a name for this person')
  }
  const currentView = await viewFor(deps, actor, row)
  if (!currentView.canAct && !(body.target && currentView.actionReason === 'needs_target')) {
    return refuse(403, 'CRM_SUGGESTION_NOT_ACTIONABLE', 'This suggestion cannot be created yet')
  }
  if (body.target) {
    const authority = await deps.prisma.commsCrmAuthority.findUnique({ where: {
      organizationId_teamId: { organizationId: row.organizationId, teamId: row.teamId },
    } })
    const mapping = ClientProfileMappingSchema.safeParse(authority?.profileModel)
    if (!authority || !suggestionAuthorityMatches(row, authority)
      || body.target.provider !== authority.provider || !mapping.success
      || mapping.data.objects[body.target.kind] !== body.target.objectId) {
      return refuse(409, 'CRM_SUGGESTION_TARGET_CHANGED',
        'Select a record in the current customer records connection')
    }
  }
  const proposed = { ...row, ...(body.name ? { displayName: body.name } : {}),
    ...(body.target ? { targetKind: body.target.kind, targetRecordId: body.target.recordId } : {}) }
  await preflightSuggestionRecord(deps.prisma, deps.crm, actor, proposed)
  const claim = await claimCreate(deps, row, { ...(body.name ? { displayName: body.name } : {}),
    ...(body.target ? { targetKind: body.target.kind, targetRecordId: body.target.recordId } : {}) })
  if (claim.count !== 1) return refuse(409, 'CRM_SUGGESTION_CHANGED',
    'This suggestion changed; review the latest card')
  const claimed = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id } })
  try {
    const result = await createSuggestionRecord(deps.prisma, deps.crm, actor, claimed)
    const updated = result.state === 'confirmation' && agentRunId
      ? await deps.prisma.commsCrmMessageSuggestion.update({ where: { id },
        data: { confirmationOriginRunId: agentRunId } }) : result.row
    await deps.publish(updated)
    return CommsCrmSuggestionDecisionResponseSchema.parse({ state: result.state,
      suggestion: await viewFor(deps, actor, updated),
      ...(result.state === 'confirmation'
        ? { message: result.message, continuation: result.continuation } : {}) })
  } catch (error) {
    await restoreDefinitiveRefusal(deps.prisma, id, error)
    await deps.publish(claimed)
    throw error
  }
}

export const confirmCrmMessageSuggestion = async (deps: Deps, actor: AuthorizedActionContext,
  id: string, continuation: string, agentRunId?: string): Promise<Result> => {
  const row = await rowFor(deps, actor, id)
  if (row.status !== 'open' || row.continuation !== continuation
    || row.decidedByUserId !== actor.actor.actorId) return refuse(409,
    'CRM_CONFIRMATION_CHANGED', 'Confirmation changed')
  if (agentRunId && (!row.confirmationOriginRunId || row.confirmationOriginRunId === agentRunId)) {
    return refuse(403, 'CRM_CONFIRMATION_REQUIRES_PERSON',
      'Wait for the person to confirm in a new request')
  }
  const authority = await deps.prisma.commsCrmAuthority.findUnique({ where: {
    organizationId_teamId: { organizationId: row.organizationId, teamId: row.teamId },
  } })
  if (!authority || !suggestionAuthorityMatches(row, authority)) return refuse(409,
    'CRM_AUTHORITY_CHANGED', 'Customer records changed; recheck this message')
  const claim = await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: {
    id, status: 'open', continuation,
  }, data: { status: 'unknown' } })
  if (claim.count !== 1) return refuse(409, 'CRM_SUGGESTION_CHANGED',
    'This suggestion changed; review the latest card')
  const claimed = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id } })
  try {
    const result = await confirmSuggestionRecord(deps.prisma, deps.crm, actor, claimed, continuation)
    const updated = result.state === 'confirmation' && agentRunId
      ? await deps.prisma.commsCrmMessageSuggestion.update({ where: { id },
        data: { confirmationOriginRunId: agentRunId } }) : result.row
    await deps.publish(updated)
    return CommsCrmSuggestionDecisionResponseSchema.parse({ state: result.state,
      suggestion: await viewFor(deps, actor, updated),
      ...(result.state === 'confirmation'
        ? { message: result.message, continuation: result.continuation } : {}) })
  } catch (error) {
    await restoreDefinitiveRefusal(deps.prisma, id, error)
    await deps.publish(claimed)
    throw error
  }
}

export const reconcileCrmMessageSuggestion = async (deps: Deps, actor: AuthorizedActionContext,
  id: string, recordId: string): Promise<Result> => {
  const row = await rowFor(deps, actor, id)
  const updated = await reconcileSuggestionRecord(deps.prisma, deps.crm, actor, row, recordId)
  await deps.publish(updated)
  return CommsCrmSuggestionDecisionResponseSchema.parse({ state: 'done',
    suggestion: await viewFor(deps, actor, updated) })
}
