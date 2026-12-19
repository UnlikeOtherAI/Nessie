import { Prisma, type PrismaClient } from '@prisma/client'
import { preparePrivateTicketOwnerGrantFromActor } from '@nessie/runtime'
import { BoardResearchAuthorizationSchema, HumanAuthorizationOriginSchema, type AgentTriggerRecord } from '@nessie/schemas'
import {
  BoardResearchAuthorityError, boardResearchRuleDigest, captureBoardResearchAuthorization, lockBoardResearchAgent,
} from './board-research-authority.js'
import { enqueueBoardResearchDispatch } from './board-research-dispatch-job.js'
import { mergeTriggerConfigPreservingIdentity, stripServerOwnedTriggerConfig } from './trigger-config-identity.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import {
  DOCUMENT_TRIGGER_NEEDS_A_PERSON,
  documentChangedConfigAsInput,
  mergeDocumentConfigPatch,
  resolveDocumentChangedTrigger,
} from './trigger-document-config.js'
import { mergeTicketConfigPatch, resolveTicketChangedTrigger, ticketChangedConfigAsInput } from './trigger-ticket-config.js'
import { isJsonRecord, mapTriggerRecord, resolveExecutionTarget, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import {
  applyTriggerEditToStandingPolicyInTransaction,
  type StandingPolicyTriggerEditEffect,
} from './standing-policy-trigger-edit.js'
import { endTicketWorkForTrigger } from './ticket-trigger-teardown.js'
import type {
  AgentTriggerEditor, AgentTriggerUpdateInput, AgentTriggerUpdateResult, AgentTriggerWriteOptions,
} from './trigger-update-input.js'

/*
 * The edits that resolve a trigger again exactly as its create does: a ticket
 * trigger (its board and column rules) and a document trigger (the space it
 * watches). Every other type's edit is in `trigger-lifecycle.ts`.
 */

/**
 * A `ticket_changed` edit. A config patch names only the keys it changes: the
 * stored config is read back in the input's words (`ticketChangedConfigAsInput`),
 * the patch laid over it one level deep (`mergeTicketConfigPatch`, so
 * `{follow: {kinds}}` keeps `includeSourceEvents`), and the whole is resolved
 * and checked again, exactly as
 * a create is — including when the edit only switches the trigger on, which is
 * when the one-pickup-per-column rule can newly bite. A refusal throws
 * `TriggerConfigRefusalError`; a name or description edit resolves nothing.
 */
export const updateTicketChangedTrigger = async (
  prisma: PrismaClient,
  existing: { agentId: string | null; config: unknown; enabled: boolean; id: string; targetChannelId: string | null },
  input: AgentTriggerUpdateInput,
  options: AgentTriggerWriteOptions,
): Promise<AgentTriggerUpdateResult | null> => {
  const actor = options.actor ?? { userId: null }
  let machineAccess: StandingPolicyTriggerEditEffect | null = null
  const agentId = existing.agentId
  if (!agentId) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const configRecord = isJsonRecord(existing.config) ? existing.config : {}
  if (configRecord.boardResearch && (options.actorContext?.actor.actorType !== 'user'
    || options.actorContext.actionContext.agentCredentialId || options.actorContext.actionContext.agentId)) {
    throw new BoardResearchAuthorityError('missing')
  }
  const original = HumanAuthorizationOriginSchema.safeParse(configRecord.authorizerOrigin)
  const prepared = original.success ? await preparePrivateTicketOwnerGrantFromActor(options.actorContext,
    { origin: original.data, ownerUserId: original.data.userId, triggerId: existing.id }) : null
  const trigger = await prisma.$transaction(async (tx) => {
    await lockBoardResearchAgent(tx, agentId)
    const current = await tx.agentTrigger.findFirst({
      where: { id: existing.id, retiredAt: null }, select: { enabled: true, status: true },
    })
    if (!current) return null
    const agent = await tx.agent.findUnique({
      where: { id: agentId },
      select: { id: true, name: true, organizationId: true },
    })
    if (!agent?.organizationId) return null
    let resolvedData: Prisma.AgentTriggerUncheckedUpdateInput = {}
    if (reresolve) {
      const resolved = await resolveTicketChangedTrigger(tx, {
        agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
        config: mergeTicketConfigPatch(
          ticketChangedConfigAsInput(existing.config),
          stripServerOwnedTriggerConfig(input.config),
        ),
        enabled: enabled ?? existing.enabled,
        excludeTriggerId: existing.id,
        ownerGrant: prepared?.grant,
        nextRunAt: input.nextRunAt,
        targetChannelId: input.targetChannelId === undefined ? existing.targetChannelId : input.targetChannelId,
        targetThreadId: input.targetThreadId,
      })
      const target = await resolveExecutionTarget(tx, agent.id, { targetChannelId: resolved.targetChannelId })
      if (!target) return null
      resolvedData = {
        config: mergeTriggerConfigPreservingIdentity(existing.config, resolved.config) as Prisma.InputJsonValue,
        scopeBoardId: resolved.scopeBoardId,
        scopeProjectId: resolved.scopeProjectId,
        targetChannelId: target.channelId,
        // One thread per ticket, never the channel's General thread (`createTicketChangedTrigger`).
        targetThreadId: null,
      }
      const previous = BoardResearchAuthorizationSchema.safeParse(configRecord.boardResearchAuthorization)
      const nextPolicy = resolved.config.boardResearch
      const unchanged = previous.success && JSON.stringify(previous.data.policy) === JSON.stringify(nextPolicy)
        && previous.data.boardId === resolved.scopeBoardId && previous.data.projectId === resolved.scopeProjectId
        && previous.data.ruleDigest === boardResearchRuleDigest(resolved.config,
          target.channelId)
      if (nextPolicy && !unchanged) {
        const authorization = await captureBoardResearchAuthorization(tx, {
          actor: options.actorContext, organizationId: agent.organizationId, projectId: resolved.scopeProjectId,
          boardId: resolved.scopeBoardId, researcherAgentId: agent.id, policy: nextPolicy,
          ruleConfig: resolved.config, targetChannelId: target.channelId,
        })
        resolvedData.config = { ...(resolvedData.config as Prisma.InputJsonObject),
          boardResearchAuthorization: authorization as unknown as Prisma.InputJsonValue }
      } else if (!nextPolicy && configRecord.boardResearchAuthorization) {
        const config = { ...(resolvedData.config as Prisma.InputJsonObject) }
        delete config.boardResearchAuthorization
        resolvedData.config = config
      }
    }
    const updated = await tx.agentTrigger.update({
      where: { id: existing.id },
      data: { description: input.description, enabled, name: input.name, status, ...resolvedData,
        ...(enabled === true && (!current.enabled || current.status !== 'active') ? { ticketEventsAfter: new Date() } : {}),
      },
    })
    // Switching it off ends the work it holds and its machine access, in this
    // same write; an edit of a pinned field suspends that access.
    if (enabled === false) {
      await endTicketWorkForTrigger(tx, { actor, reason: 'trigger_disabled', triggerId: existing.id })
    } else if (reresolve) {
      machineAccess = await applyTriggerEditToStandingPolicyInTransaction(tx, { actor, trigger: updated })
    }
    const saved = isJsonRecord(updated.config) ? updated.config : {}
    if (saved.boardResearch && updated.enabled && updated.status === 'active') {
      await enqueueBoardResearchDispatch(tx, { organizationId: agent.organizationId,
        triggerId: updated.id, causeId: updated.updatedAt.toISOString() })
    }
    return updated
  })
  return trigger
    ? { ...mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE), ...(machineAccess ? { machineAccess } : {}) }
    : null
}

/**
 * A `document_changed` edit: the patch over the stored config
 * (`mergeDocumentConfigPatch`), resolved and checked again as a create is —
 * the editor, when a person, must be able to read the space it now watches.
 * Switching it back on resolves it too, so a space that went private, or an
 * agent that lost its channel, is refused rather than re-armed.
 */
export const updateDocumentChangedTrigger = async (
  prisma: PrismaClient,
  existing: { agentId: string | null; config: unknown; id: string; targetChannelId: string | null },
  input: AgentTriggerUpdateInput,
  editor: AgentTriggerEditor | null,
): Promise<AgentTriggerRecord | null> => {
  const agentId = existing.agentId
  if (!agentId) return null
  const status = input.status ?? (input.enabled === undefined ? undefined : input.enabled ? 'active' : 'paused')
  const enabled = status === 'paused' ? false : input.enabled
  const reresolve = enabled === true || input.config !== undefined || input.nextRunAt !== undefined
    || input.targetChannelId !== undefined || input.targetThreadId !== undefined
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: { id: true, name: true, organizationId: true },
  })
  if (!agent?.organizationId) return null
  let resolvedData: Prisma.AgentTriggerUncheckedUpdateInput = {}
  if (reresolve) {
    // A change to what it watches, or switching it back on, is a person's —
    // asked whether they can read it — never a token's or an agent's alone.
    if (!editor) {
      throw new TriggerConfigRefusalError([{ path: 'config', reason: DOCUMENT_TRIGGER_NEEDS_A_PERSON }])
    }
    const resolved = await resolveDocumentChangedTrigger(prisma, {
      agent: { id: agent.id, name: agent.name, organizationId: agent.organizationId },
      author: editor,
      config: mergeDocumentConfigPatch(
        documentChangedConfigAsInput(existing.config),
        stripServerOwnedTriggerConfig(input.config),
      ),
      nextRunAt: input.nextRunAt,
      targetChannelId: input.targetChannelId === undefined ? existing.targetChannelId : input.targetChannelId,
      targetThreadId: input.targetThreadId,
    })
    const target = await resolveExecutionTarget(prisma, agent.id, { targetChannelId: resolved.targetChannelId })
    if (!target) return null
    resolvedData = {
      config: mergeTriggerConfigPreservingIdentity(existing.config, resolved.config) as Prisma.InputJsonValue,
      scopeProjectId: resolved.scopeProjectId,
      scopeBoardId: null,
      targetChannelId: target.channelId,
      targetThreadId: null,
    }
  }
  const updated = await prisma.agentTrigger.update({
    where: { id: existing.id },
    data: { description: input.description, enabled, name: input.name, status, ...resolvedData },
  })
  return mapTriggerRecord(updated, TRIGGER_ADMIN_AUDIENCE)
}
