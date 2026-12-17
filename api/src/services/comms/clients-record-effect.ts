import { createMcpSecretResolver } from '@nessie/mcp-manage'
import type { PrismaClient } from '@prisma/client'
import {
  APPROVAL_ACTIONS,
  ClientTaskReferenceSchema,
  CommsRecordValueSchema,
  isLifecycleField,
  type AuthorizedActionContext,
  type ClientTaskReference,
} from '@nessie/schemas'
import { commsConversationClientRecord } from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { pairedApprovalPerson } from '../mcp-agent/approval-authority.js'
import { createClientTaskService } from './client-tasks.js'
import { createCrmRecordService } from './crm-records/service.js'
import { CrmRecordError } from './crm-records/provider.js'

/*
 * Approve on a `clients.record.apply` card (docs/standards/clients-records.md
 * → "Approval"): the person who pressed applies the customer run's `stage` or
 * `follow_up` entry as themself, through the same CRM and Clients Task writers
 * their own clicks use, with their own CRM authority. Nothing applies one
 * without that press: there is no standing grant. The entry's value was
 * validated when it was written and is validated again here. The client
 * record it was proposed for was frozen on the entry; the conversation's
 * structure is read again, and a conversation that now points at another
 * record settles the entry `failed` with `record_changed`, applying nothing.
 * The presser must still hold a role on the channel in the team they are
 * working in.
 */

export type ClientRecordEffectServices = {
  crm: ReturnType<typeof createCrmRecordService>
  tasks: ReturnType<typeof createClientTaskService>
}

export const createClientRecordEffectServices = (deps: RouteDeps): ClientRecordEffectServices => {
  const crm = createCrmRecordService({
    prisma: deps.prisma, secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: { mcpUrl: deps.config.integrations.deepCrmMcpUrl, identity: deps.deepCrmMcpIdentity ?? null },
    encryptionKeyRing: deps.encryptionKeyRing,
  })
  return { crm, tasks: createClientTaskService(deps, crm) }
}

/** Made the first time an effect asks, so an approval route that never sees one builds nothing. */
export const lazyClientRecordEffects = (deps: RouteDeps): (() => ClientRecordEffectServices) => {
  let services: ClientRecordEffectServices | undefined
  return () => {
    services ??= createClientRecordEffectServices(deps)
    return services
  }
}

type EffectResult = { note?: string; retry?: boolean }

const sameStage = (option: { value: string; label: string }, wanted: string): boolean => {
  const fold = (value: string) => value.normalize('NFC').trim().toLocaleLowerCase()
  return fold(option.value) === fold(wanted) || fold(option.label) === fold(wanted)
}

const sameReference = (left: ClientTaskReference, right: ClientTaskReference): boolean =>
  left.provider === right.provider && left.teamId === right.teamId && left.objectId === right.objectId
  && left.recordId === right.recordId

/** The record's name and current stage, read as the viewer, for the Inbox line; display only. */
export const readClientForRecordLine = async (
  services: ClientRecordEffectServices,
  actor: AuthorizedActionContext,
  reference: ClientTaskReference,
): Promise<{ label: string | null; stage: string | null }> => {
  const { schema, record } = await services.crm.get(actor, { kind: 'objects', provider: reference.provider,
    teamId: reference.teamId, objectId: reference.objectId }, reference.recordId)
  const field = schema.fields.find((candidate) => isLifecycleField(candidate.key))
  const current = field ? record.values[field.key] : undefined
  const option = field?.options.find((candidate) => candidate.value === current)
  return { label: record.displayName ?? null,
    stage: option?.label ?? (typeof current === 'string' && current.length > 0 ? current : null) }
}

/** The stage, matched exactly against the record's live lifecycle options, written as the presser. */
const applyStage = async (
  services: ClientRecordEffectServices,
  actor: AuthorizedActionContext,
  reference: ClientTaskReference,
  stage: string,
): Promise<string | null> => {
  const scope = { kind: 'objects' as const, provider: reference.provider, teamId: reference.teamId,
    objectId: reference.objectId }
  const { schema, record } = await services.crm.get(actor, scope, reference.recordId)
  const field = schema.fields.find((candidate) => isLifecycleField(candidate.key) && !candidate.readOnly)
  if (!field) return 'no_stage_field'
  const option = field.options.find((candidate) => sameStage(candidate, stage))
  if (!option) return 'unknown_stage'
  if (record.values[field.key] === option.value) return null
  const written = await services.crm.write(actor, scope, { operation: 'update', recordId: reference.recordId,
    version: record.version, authorityVersion: schema.authorityVersion, schemaVersion: schema.schemaVersion,
    values: { [field.key]: option.value } })
  return written.state === 'done' ? null : 'crm_confirmation'
}

const settle = async (
  prisma: PrismaClient,
  entryId: string,
  outcome: { status: 'applied'; appliedByUserId: string } | { status: 'failed'; failureReason: string },
): Promise<void> => {
  await prisma.commsRecordEntry.updateMany({ where: { id: entryId, status: 'awaiting_approval' },
    data: { ...outcome, settledAt: new Date() } })
}

/** The shared claim writes this receipt only after checking approvals_write under lock. */
const approvedThroughPairedConnection = async (
  prisma: PrismaClient, approvalId: string, actor: AuthorizedActionContext,
) =>
  pairedApprovalPerson(actor) && Boolean(await prisma.auditLog.findFirst({
    where: {
      organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId, actorType: 'user',
      actorId: actor.actor.actorId, resourceType: 'approval', resourceId: approvalId, action: 'approval.approved',
      outcome: 'success', entryHash: { not: null }, requestId: actor.actionContext.requestId,
      AND: [
        { metadata: { path: ['agentCredentialId'], equals: actor.actionContext.agentCredentialId! } },
        { metadata: { path: ['via'], equals: 'mcp_agent_credential' } },
        { metadata: { path: ['action'], equals: APPROVAL_ACTIONS.clientsRecordApply } },
      ],
    },
    select: { id: true },
  }))

export const runClientsRecordApplyEffect = async (
  prisma: PrismaClient,
  services: (() => ClientRecordEffectServices) | undefined,
  approval: { id: string },
  actor: AuthorizedActionContext,
): Promise<EffectResult> => {
  const entry = await prisma.commsRecordEntry.findFirst({ where: { approvalRequestId: approval.id,
    organizationId: actor.tenant.organizationId }, select: { id: true, status: true, kind: true, value: true,
    endpointId: true, conversationId: true, teamId: true, organizationId: true, clientRecordRef: true } })
  if (!entry) return { note: 'customer record entry no longer exists' }
  if (entry.status !== 'awaiting_approval') return { note: `customer record entry already ${entry.status}` }
  const fail = async (failureReason: string): Promise<EffectResult> => {
    await settle(prisma, entry.id, { status: 'failed', failureReason })
    return { note: `customer record entry not applied: ${failureReason}` }
  }
  if (actor.actor.actorType !== 'user' || actor.actionContext.machinePurpose
    || (actor.actionContext.agentCredentialId && !await approvedThroughPairedConnection(prisma, approval.id, actor))) {
    return fail('person_required')
  }
  if (actor.tenant.teamId !== entry.teamId) return fail('other_team')
  const grant = await prisma.commsEndpointGrant.findUnique({ where: { endpointId_userId: {
    endpointId: entry.endpointId, userId: actor.actor.actorId } }, select: { userId: true } })
  if (!grant) return fail('presser_not_on_channel')
  const value = CommsRecordValueSchema.safeParse(entry.value)
  if (!value.success || value.data.kind !== entry.kind) return fail('malformed')
  const reference = await commsConversationClientRecord(prisma, { organizationId: entry.organizationId,
    teamId: entry.teamId, conversationId: entry.conversationId })
  if (!reference) return fail('no_record')
  // The record the person was shown is the one the proposal was made for; a relinked conversation is stale.
  const frozen = ClientTaskReferenceSchema.safeParse(entry.clientRecordRef)
  if (!frozen.success || !sameReference(frozen.data, reference)) return fail('record_changed')
  if (!services) return { note: 'client record services are not available in this process', retry: true }
  try {
    if (value.data.kind === 'stage') {
      const refused = await applyStage(services(), actor, reference, value.data.stage)
      if (refused) return fail(refused)
    } else if (value.data.kind === 'follow_up') {
      // The entry's id is the task's, so a redelivered effect reads the task it already made.
      await services().tasks.create(actor, { title: value.data.title, clientReference: reference,
        dueDate: `${value.data.dueDate}T12:00:00.000Z`, assigneeUserId: value.data.assigneeUserId },
      entry.id, { kind: 'session' })
    } else {
      return fail('not_an_approval_kind')
    }
  } catch (error) {
    if (!(error instanceof CrmRecordError)) throw error
    // The CRM did not answer: the decision stands and the effect is tried again.
    if (error.status >= 500) return { note: `CRM unavailable (${error.code})`, retry: true }
    return fail(error.code.toLowerCase())
  }
  await settle(prisma, entry.id, { status: 'applied', appliedByUserId: actor.actor.actorId })
  return { note: 'customer record entry applied' }
}
