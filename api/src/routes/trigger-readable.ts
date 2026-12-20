import { isAdminActor, readArrivalWatch } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import type { Prisma } from '@prisma/client'

import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentTriggerHolderWhere, installHooksFor,
  hasMailRoutingTrigger, isOwnEmailReplyTrigger, readOwnPersonalAssistantTriggerHolder } from '@nessie/team-admin'
import { z } from 'zod'
import { manualStartDeliveryWhere, manualStartViewer, ownManualStartDeliveryWhere,
  withoutManualStarts } from '../services/manual-start-visibility.js'

import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from '../services/trigger-shared.js'
import { triggerOperationScope, triggerOperationWhere, triggerRevisionWhere,
  type TriggerOperationScope } from '../services/trigger-operation-scope.js'
import type { RouteDeps } from './types.js'
import { PersonalAutomationAuthorizationError, readPrivatePersonalAutomation }
  from '../services/personal-automation-source.js'
import { ownDirectRoomTriggerHolder } from '../services/direct-room-trigger-read.js'
import { canEditTicketTriggerBoard, ticketTriggerAuthorOf } from '../services/ticket-trigger-board.js'

const TriggerIdSchema = z.string().uuid()

/**
 * A trigger its own page may show this person
 * (docs/standards/ticket-work-machine-access.md â†’ "Where it is set up"): an
 * owner, through the gates every Triggers read uses and with the owner
 * audience; for an internal event's trigger, whoever its event's `readableBy`
 * hook admits; or, for a ticket trigger, the person who set it up while they
 * can still edit its board â€” the one person who can set up its Machine
 * access, which lives on that page. Anyone else, an author who has since lost
 * the board, and any id that is not a trigger here, is not found.
 *
 * First, for the signed-in person in their own session (`personSession`,
 * `isPersonsOwnSession`): a trigger their agent's Triggers tab lists them
 * through their DM with it (`ownDirectRoomTriggerHolder`), so the tab and the
 * page admit the same rows.
 */
export const createTriggerReader = (deps: Pick<RouteDeps, 'isTriggerAccessibleToActor' | 'prisma'>) =>
  async (actorContext: AuthorizedActionContext, triggerId: string, options: {
    personSession?: boolean; directRoomOnly?: boolean
  } = {}) => {
    if (!TriggerIdSchema.safeParse(triggerId).success) return null
    const scope = triggerOperationScope(actorContext, triggerId)
    const mailboxScope = { ...scope, includeRetiredMailbox: true as const }
    const row = await deps.prisma.agentTrigger.findFirst({ where: triggerOperationWhere(mailboxScope) })
    if (!row) return null
    const readCurrent = async (options: {
      scope?: TriggerOperationScope
      audience?: typeof TRIGGER_ADMIN_AUDIENCE
      receipt?: Prisma.AgentTriggerDeliveryWhereInput
    } = {}) => {
      const readScope = options.scope ?? scope
      const current = await deps.prisma.agentTrigger.findFirst({
        where: triggerOperationWhere(readScope,
          triggerRevisionWhere(row), { updatedAt: row.updatedAt }, options.receipt
            ? { deliveries: { some: options.receipt } } : withoutManualStarts),
        include: { agent: { select: { name: true } } },
      })
      return current ? { record: { ...mapTriggerRecord(current, options.audience),
        ...(options.receipt ? { privateManualStart: true } : {}) }, scope: readScope } : null
    }
    if (options.personSession && row.agentId) {
      const own = await ownDirectRoomTriggerHolder(deps.prisma, actorContext, row.agentId, row.id)
      if (own && await deps.prisma.agentTrigger.count({
        where: { AND: [{ id: row.id }, agentTriggerHolderWhere(row.agentId, own)] },
      }) > 0) {
        return readCurrent(hasMailRoutingTrigger(row.config) ? { scope: mailboxScope } : {})
      }
    }
    // Outside Admin there is only the DM above or the person's own Assistant.
    // A board, installed event or repository must never widen this read.
    if (options.directRoomOnly) {
      if (!options.personSession || !row.agentId) return null
      const holder = await readOwnPersonalAssistantTriggerHolder(deps.prisma, actorContext, row.agentId)
      if (!holder) return null
      // The mail reader below checks PA authorship and the live mailbox grant,
      // including history for a retired rule. An unpopulated list holder excludes mail.
      if (!hasMailRoutingTrigger(row.config) && !await deps.prisma.agentTrigger.count({
        where: { AND: [{ id: row.id }, agentTriggerHolderWhere(row.agentId, holder)] },
      })) return null
    }
    if (hasMailRoutingTrigger(row.config)) {
      if (!row.agentId || !await deps.isTriggerAccessibleToActor(actorContext, { id: row.id, agentId: row.agentId })) {
        return null
      }
      return readCurrent({ scope: mailboxScope })
    }
    if (row.type === 'manual') {
      const viewer = manualStartViewer(actorContext)
      const receipt = await deps.prisma.agentTriggerDelivery.findFirst({
        where: { triggerId, ...manualStartDeliveryWhere },
        select: { id: true },
      })
      if (receipt) {
        return viewer ? readCurrent({ receipt: { id: receipt.id, ...ownManualStartDeliveryWhere(viewer) } }) : null
      }
    }
    // A saved legacy email notification, and an arrival watch on any source
    // (docs/standards/arrival-watches.md), remains its PA author's own. Reading
    // it adds neither a stamped email source nor any automatic-reply approval.
    const config = row.config && typeof row.config === 'object' && !Array.isArray(row.config) ? row.config : null
    if (config && Object.hasOwn(config, 'emailSource')
      && await isOwnEmailReplyTrigger(deps.prisma, actorContext, row.id)) {
      return readCurrent()
    }
    if (row.agentId && row.type === 'event' && config && !Object.hasOwn(config, 'emailSource')
      && (Array.isArray(config['events']) && config['events'].includes('comms.email.received')
        || readArrivalWatch(config) !== null)) {
      const holder = await readOwnPersonalAssistantTriggerHolder(deps.prisma, actorContext, row.agentId)
      if (holder) return await deps.isTriggerAccessibleToActor(actorContext, { id: row.id, agentId: row.agentId })
        ? readCurrent() : null
    }
    if (isAdminActor(actorContext)) {
      const record = mapTriggerRecord(row, TRIGGER_ADMIN_AUDIENCE)
      return (await deps.isTriggerAccessibleToActor(actorContext, record))
        ? readCurrent({ audience: TRIGGER_ADMIN_AUDIENCE }) : null
    }
    if (row.type === 'scheduled' && actorContext.actor.actorType === 'user') {
      const record = mapTriggerRecord(row)
      if (!await deps.isTriggerAccessibleToActor(actorContext, record)) return null
      try {
        await readPrivatePersonalAutomation(deps.prisma, { ...scope,
          teamId: selectedTeamIdOf(actorContext.tenant), ownerUserId: actorContext.actor.actorId })
        return readCurrent()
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
        ? readCurrent()
        : null
    }
    const author = ticketTriggerAuthorOf(row)
    if (actorContext.actor.actorType !== 'user' || author?.userId !== actorContext.actor.actorId) return null
    return await canEditTicketTriggerBoard(deps.prisma, actorContext, author.boardId) ? readCurrent() : null
  }
