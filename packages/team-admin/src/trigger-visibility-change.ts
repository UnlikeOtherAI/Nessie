import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import type {
  AgentTriggerType, AgentVisibility, AuthorizedActionContext, ScheduledTriggerLaunchOrigin,
} from '@nessie/schemas'

import {
  approvesAsCarriedPerson, CARRIED_AUTHORITY_CONFIG_KEY, stampCarriedAuthority,
} from './trigger-carried-authority.js'
import { TriggerConfigRefusalError } from './trigger-config-refusal.js'
import { verifyTriggerLaunchOrigin } from './trigger-origin-authority.js'
import {
  resolveTriggerVisibility, TRIGGER_VISIBILITY_REFUSALS, triggerVisibilityOf, type TriggerVisibility,
} from './trigger-visibility.js'

/**
 * Changing whose a saved trigger is (docs/standards/trigger-visibility.md).
 *
 * The change is a change of the identity its fires carry, and nothing else
 * about the trigger moves. Made private, it carries the person who made it so,
 * from their own live session: it becomes theirs, and stops being read by
 * anybody else. Made team-wide, it carries nobody: the person who made it so
 * is recorded as who armed it and pays for it, and loses nothing but the
 * access it borrowed from them.
 *
 * Only its owner reaches a private trigger at all, so only its owner can give
 * it to the team; anybody who can change a team-wide one can take it for
 * themself, which is what deleting it and making a private one would do.
 */

const refuse = (reason: string): never => {
  throw new TriggerConfigRefusalError([{ path: 'visibility', reason }])
}

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? { ...value as Record<string, unknown> } : {}

/** A trigger that answers one person's mail keeps the owner its consent names (docs/standards/email-triggers.md). */
const EMAIL_OWNED = 'An email trigger belongs to the person whose mail it answers. Set up another one instead.'
const WORKFLOW_OWNED = 'A workflow\'s triggers belong to the team it is installed in.'

export type TriggerVisibilityChangeInput = {
  existing: {
    agent: { agentKind: string; visibility?: AgentVisibility | null } | null
    agentId: string | null
    config: unknown
    /** Set on a catalogue event's trigger, which is the team's by what it does. */
    eventName?: string | null
    targetChannelId: string | null
    targetThreadId: string | null
    type: AgentTriggerType
  }
  requested: TriggerVisibility | undefined
  actorContext?: AuthorizedActionContext | undefined
  /** The person making the change, captured from their live session (`captureScheduledLaunchOrigin`). */
  origin?: ScheduledTriggerLaunchOrigin | undefined
}

/**
 * The trigger's config with its identity changed over, or null when the save
 * asks for what the trigger already is. A refusal throws
 * `TriggerConfigRefusalError` on `visibility`.
 */
export const changeTriggerVisibility = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: TriggerVisibilityChangeInput,
): Promise<Record<string, unknown> | null> => {
  const { existing, requested } = input
  if (requested === undefined || requested === triggerVisibilityOf(existing)) return null
  if (!existing.agent || !existing.agentId) return refuse(WORKFLOW_OWNED)
  if (existing.eventName) return refuse(TRIGGER_VISIBILITY_REFUSALS.teamWork)
  const config = recordOf(existing.config)
  if (config['emailSource'] != null || config['mailboxRouting'] != null) return refuse(EMAIL_OWNED)
  // The same rule a create is held to: the Personal Assistant, a private
  // agent and the team's project work each stay what they are.
  resolveTriggerVisibility({ agent: existing.agent, config, requested, type: existing.type })

  const origin = input.origin
  if (!origin || input.actorContext?.actionContext.agentCredentialId
    || !await verifyTriggerLaunchOrigin(prisma, origin, input.actorContext)) {
    return refuse(TRIGGER_VISIBILITY_REFUSALS.needsPerson)
  }

  config['visibilityRevision'] = randomUUID()
  if (requested === 'team') {
    delete config['createdByUserId']
    delete config['launchOrigin']
    // The approval of the person it carried goes with them.
    delete config[CARRIED_AUTHORITY_CONFIG_KEY]
    return { ...config, authorizerOrigin: origin }
  }

  delete config['authorizerOrigin']
  const owned = { ...config, createdByUserId: origin.userId, launchOrigin: origin }
  const isSchedule = existing.type === 'scheduled' || existing.type === 'interval'
  // A schedule its new owner takes themself carries them over exactly this work.
  return isSchedule && approvesAsCarriedPerson(input.actorContext, origin.userId)
    ? stampCarriedAuthority(owned, origin.userId,
      { targetChannelId: existing.targetChannelId, targetThreadId: existing.targetThreadId })
    : owned
}
