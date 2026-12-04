import { Prisma } from '@prisma/client'
import {
  isInternalEventTriggerConfig, type AgentTriggerType, type AgentTriggerVisibility, type AgentVisibility,
} from '@nessie/schemas'

import { TriggerConfigRefusalError } from './trigger-config-refusal.js'

/**
 * Whether a trigger is one person's or the team's
 * (docs/standards/trigger-visibility.md).
 *
 * A private trigger is its owner's alone: nobody else reads, changes or fires
 * it, and every run it starts acts as that person, so the agent reaches the
 * files and connected accounts that person reaches. A team-wide trigger is
 * read by everybody who can use its agent, and its runs act as the agent
 * itself, with the access the agent has in the team and under the person who
 * armed it as the payer only.
 *
 * So the answer is derived, not stored. A trigger is private exactly when it
 * carries a person: the `createdByUserId` its fires act as, stamped with its
 * `launchOrigin` by the server and never given by a client
 * (`trigger-config-identity.ts`). A second stored fact could disagree with the
 * identity a fire really uses, and a trigger that read as team-wide while
 * running as somebody is the one failure this rule exists to prevent. There is
 * nothing to migrate either: a schedule saved before this existed already
 * carries its creator, and reads as theirs at once.
 *
 * Two kinds of row carry a person and are still the team's. A Sentry webhook
 * replays its installer to reach the project its issues go to, and files them
 * for everybody (docs/standards/sentry-issue-triage.md). A workflow's triggers
 * are its installation's team's.
 *
 * The rule is stated twice below, once for a row in hand and once for the
 * database, because a list has to filter on the server. They sit together so
 * they change together, and `test/trigger-visibility-db.test.ts` holds them to
 * the same answer for every shape a row takes.
 */

export type TriggerVisibility = AgentTriggerVisibility

type VisibilityCandidate = { agentId?: string | null | undefined; config: unknown; type: AgentTriggerType }

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}

export const triggerVisibilityOf = (trigger: VisibilityCandidate): TriggerVisibility => {
  const config = recordOf(trigger.config)
  const sentryWebhook = trigger.type === 'webhook' && config['sentry'] != null
  return Boolean(trigger.agentId) && config['createdByUserId'] != null && !sentryWebhook
    ? 'private'
    : 'team'
}

/** The one person a private trigger belongs to. Null for a team-wide one, and for a malformed owner: nobody. */
export const privateTriggerOwnerOf = (trigger: VisibilityCandidate): string | null => {
  if (triggerVisibilityOf(trigger) !== 'private') return null
  const owner = recordOf(trigger.config)['createdByUserId']
  return typeof owner === 'string' ? owner : null
}

/** May this person read the trigger at all, before any other gate. `null` is no person: a token or an agent. */
export const isTriggerVisibleTo = (trigger: VisibilityCandidate, viewerUserId: string | null): boolean =>
  triggerVisibilityOf(trigger) === 'team' || (viewerUserId !== null && privateTriggerOwnerOf(trigger) === viewerUserId)

const NO_PERSON: Prisma.AgentTriggerWhereInput = { config: { path: ['createdByUserId'], equals: Prisma.AnyNull } }
const SENTRY_WEBHOOK: Prisma.AgentTriggerWhereInput = {
  type: 'webhook',
  config: { path: ['sentry'], not: Prisma.AnyNull },
}

/**
 * `triggerVisibilityOf(...) === 'team'`, as the database answers it. Written
 * as the cases that make a trigger the team's rather than as `NOT` over the
 * private one: a JSON path comparison answers NULL for a key that is not
 * there, and a row the database cannot decide would be shown to nobody.
 */
export const teamTriggerWhere = {
  OR: [{ agentId: null }, NO_PERSON, SENTRY_WEBHOOK],
} satisfies Prisma.AgentTriggerWhereInput

/** `isTriggerVisibleTo`, as the database answers it. */
export const visibleTriggerWhere = (viewerUserId: string | null): Prisma.AgentTriggerWhereInput =>
  viewerUserId === null
    ? teamTriggerWhere
    : { OR: [...teamTriggerWhere.OR, { config: { path: ['createdByUserId'], equals: viewerUserId } }] }

/** The types a person chooses private or team-wide for. Every other type is one or the other by what it does. */
const CHOICE_TYPES: readonly AgentTriggerType[] = ['manual', 'scheduled', 'interval', 'webhook', 'event']

/**
 * Does the person setting this up choose? Not for a trigger that does the
 * team's work as the agent in a project channel (a ticket's, a document's, a
 * catalogue event's), nor for a Sentry webhook.
 */
export const triggerVisibilityIsChosen = (type: AgentTriggerType, config: unknown): boolean =>
  CHOICE_TYPES.includes(type)
  && !(type === 'event' && isInternalEventTriggerConfig(config))
  && !(type === 'webhook' && recordOf(config)['sentry'] != null)

/**
 * What a new trigger is when nobody says: a schedule is its creator's, as it
 * always was, and anything woken from outside (a webhook, an event, a press of
 * Run) is the team's.
 */
export const defaultTriggerVisibility = (type: AgentTriggerType): TriggerVisibility =>
  type === 'scheduled' || type === 'interval' ? 'private' : 'team'

export const TRIGGER_VISIBILITY_REFUSALS = {
  personalAssistant: 'A Personal Assistant trigger is always private: the assistant acts for its person.',
  privateAgent: 'A private agent\'s triggers are always private: only its owner can use the agent.',
  teamWork: 'This kind of trigger does the team\'s work in a project channel, as the agent itself. '
    + 'It is always team-wide.',
  needsPerson: 'A private trigger runs as a person. Only that person, signed in, can make a trigger private.',
} as const

/**
 * The visibility a trigger is created or saved with: what was asked for where
 * the person chooses, else what the trigger is by its agent and its type.
 * Asking for the other one is refused in words, never silently changed.
 */
export const resolveTriggerVisibility = (input: {
  agent: { agentKind: string; visibility?: AgentVisibility | null }
  config: unknown
  requested: TriggerVisibility | undefined
  type: AgentTriggerType
}): TriggerVisibility => {
  const refuse = (reason: string): never => {
    throw new TriggerConfigRefusalError([{ path: 'visibility', reason }])
  }
  // The Personal Assistant first: every type it holds acts for its person.
  if (input.agent.agentKind === 'personal_assistant') {
    return input.requested === 'team' ? refuse(TRIGGER_VISIBILITY_REFUSALS.personalAssistant) : 'private'
  }
  if (!triggerVisibilityIsChosen(input.type, input.config)) {
    return input.requested === 'private' ? refuse(TRIGGER_VISIBILITY_REFUSALS.teamWork) : 'team'
  }
  if (input.agent.visibility === 'private') {
    return input.requested === 'team' ? refuse(TRIGGER_VISIBILITY_REFUSALS.privateAgent) : 'private'
  }
  return input.requested ?? defaultTriggerVisibility(input.type)
}
