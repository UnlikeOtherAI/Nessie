import { isAdminActor } from '@nessie/schemas'
import { projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentTriggerScopeWhere, canActorEditProjectBoards, installHooksFor,
  hasMailRoutingTrigger, isOwnEmailReplyTrigger, readOwnPersonalAssistantTriggerHolder } from '@nessie/team-admin'
import { z } from 'zod'
import { manualStartDeliveryWhere, manualStartViewer, ownManualStartDeliveryWhere } from '../services/manual-start-visibility.js'

import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from '../services/trigger-shared.js'
import type { RouteDeps } from './types.js'
import { PersonalAutomationAuthorizationError, readPrivatePersonalAutomation }
  from '../services/personal-automation-source.js'

const TriggerIdSchema = z.string().uuid()

/** Who set a ticket trigger up (`config.authorUserId`, server-owned and never answered), and its board. */
const ticketTriggerAuthorOf = (
  trigger: { config: unknown; type: string },
): { boardId: string; userId: string } | null => {
  if (trigger.type !== 'ticket_changed' || !trigger.config || typeof trigger.config !== 'object') return null
  const { authorUserId, boardId } = trigger.config as { authorUserId?: unknown; boardId?: unknown }
  return typeof authorUserId === 'string' && typeof boardId === 'string' ? { boardId, userId: authorUserId } : null
}

/**
 * A trigger its own page may show this person
 * (docs/standards/ticket-work-machine-access.md â†’ "Where it is set up"): an
 * owner, through the gates every Triggers read uses and with the owner
 * audience; for an internal event's trigger, whoever its event's `readableBy`
 * hook admits; or, for a ticket trigger, the person who set it up while they
 * can still edit its board â€” the one person who can set up its Machine
 * access, which lives on that page. Anyone else, an author who has since lost
 * the board, and any id that is not a trigger here, is not found.
 */
export const createTriggerReader = (deps: Pick<RouteDeps, 'isTriggerAccessibleToActor' | 'prisma'>) =>
  async (actorContext: AuthorizedActionContext, triggerId: string) => {
    if (!TriggerIdSchema.safeParse(triggerId).success) return null
    const scope = { organizationId: actorContext.tenant.organizationId, triggerId }
    const row = await deps.prisma.agentTrigger.findFirst({ where: agentTriggerScopeWhere(scope, true) })
    if (!row) return null
    if (hasMailRoutingTrigger(row.config)) {
      if (!row.agentId || !await deps.isTriggerAccessibleToActor(actorContext, { id: row.id, agentId: row.agentId })) {
        return null
      }
      return { record: mapTriggerRecord(row), scope }
    }
    if (row.type === 'manual') {
      const viewer = manualStartViewer(actorContext)
      const receipt = await deps.prisma.agentTriggerDelivery.findFirst({
        where: { triggerId, ...manualStartDeliveryWhere },
        select: { id: true },
      })
      if (receipt) {
        if (!viewer || !await deps.prisma.agentTriggerDelivery.count({
          where: { id: receipt.id, ...ownManualStartDeliveryWhere(viewer) },
        })) return null
        return { record: { ...mapTriggerRecord(row), privateManualStart: true }, scope }
      }
    }
    // A saved legacy email notification remains its PA author's own. Reading
    // it adds neither a stamped email source nor any automatic-reply approval.
    const config = row.config && typeof row.config === 'object' && !Array.isArray(row.config) ? row.config : null
    if (config && Object.hasOwn(config, 'emailSource')
      && await isOwnEmailReplyTrigger(deps.prisma, actorContext, row.id)) {
      return { record: mapTriggerRecord(row), scope }
    }
    if (row.agentId && row.type === 'event' && config && !Object.hasOwn(config, 'emailSource')
      && Array.isArray(config['events']) && config['events'].includes('comms.email.received')) {
      const holder = await readOwnPersonalAssistantTriggerHolder(deps.prisma, actorContext, row.agentId)
      if (holder) return await deps.isTriggerAccessibleToActor(actorContext, { id: row.id, agentId: row.agentId })
        ? { record: mapTriggerRecord(row), scope } : null
    }
    if (isAdminActor(actorContext)) {
      const record = mapTriggerRecord(row, TRIGGER_ADMIN_AUDIENCE)
      return (await deps.isTriggerAccessibleToActor(actorContext, record)) ? { record, scope } : null
    }
    if (row.type === 'scheduled' && actorContext.actor.actorType === 'user') {
      const record = mapTriggerRecord(row)
      if (!await deps.isTriggerAccessibleToActor(actorContext, record)) return null
      try {
        await readPrivatePersonalAutomation(deps.prisma, { ...scope,
          teamId: selectedTeamIdOf(actorContext.tenant), ownerUserId: actorContext.actor.actorId })
        return { record, scope }
      } catch (error) {
        if (!(error instanceof PersonalAutomationAuthorizationError)) throw error
        return null
      }
    }
    // An internal event's trigger is read too by whoever its event's install
    // hook admits (docs/standards/internal-events.md â†’ "Hooks"): the managers
    // of a Clients channel read the trigger that answers it.
    const readableBy = row.eventName && row.scopeRef ? installHooksFor(row.eventName).readableBy : undefined
    if (readableBy && row.scopeRef) {
      return await readableBy(deps.prisma, { actor: actorContext, scopeRef: row.scopeRef })
        ? { record: mapTriggerRecord(row), scope }
        : null
    }
    const author = ticketTriggerAuthorOf(row)
    if (actorContext.actor.actorType !== 'user' || author?.userId !== actorContext.actor.actorId) return null
    const board = await deps.prisma.board.findFirst({
      where: { id: author.boardId, organizationId: scope.organizationId,
        project: { is: projectInTeamWhere(selectedTeamIdOf(actorContext.tenant)) } }, select: { projectId: true },
    })
    if (!board?.projectId || !await canActorEditProjectBoards(deps.prisma, actorContext, board.projectId)) return null
    return { record: mapTriggerRecord(row), scope }
  }
