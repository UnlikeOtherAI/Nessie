import type { Prisma, PrismaClient } from '@prisma/client'
import {
  internalEventFixtureHooks,
  NEWSLETTER_ACTIVITY_EVENT,
  SOCIAL_PAGE_COMMENT_EVENT,
  type AuthorizedActionContext,
  type InternalEventName,
} from '@nessie/schemas'

import { supportInstall } from './support-triage-access.js'
import { boardIssueArrivedInstallHooks } from './board-issue-arrived-install.js'
import { newsletterActivityInstallHooks } from './newsletter-follow-up-install.js'
import { socialPageCommentInstallHooks } from './social-page-comment-install.js'
import type { TriggerConfigRefusal } from './trigger-config-refusal.js'

/**
 * Who may attach a trigger to an internal event, where its threads open, who
 * is told when it stops and who may read it beside an owner
 * (docs/standards/internal-events.md → "Hooks"). Looked up by the event's
 * name; an event with no entry here keeps every default:
 *
 * - `authorize`: the Triggers routes' own owner gate, nothing more;
 * - `resolveTargetChannel`: none — a `public_project_channel` event resolves
 *   its channel with `resolveTriggerTargetChannel`, and an `event_owned` event
 *   must name one here;
 * - `healthRecipients`: the organisation's owners, as for every trigger;
 * - `readableBy`: nobody beside an owner.
 */
export type InternalEventInstallHooks = {
  /** Null admits; a refusal lands on the scope field (or `config` when the event has none). */
  authorize?: (tx: Prisma.TransactionClient, input: {
    organizationId: string
    /** Null for a create, edit or resume with no person behind it. */
    author: { userId: string } | null
    scopeRef: string
    agent: { id: string; name: string }
    /** The trigger being edited or resumed; null for a create. */
    triggerId: string | null
    targetChannelId?: string | null
    config: Record<string, unknown>
  }) => Promise<TriggerConfigRefusal | null>
  /** `event_owned` events: the channel the threads open in, created if needed, the agent bound. */
  resolveTargetChannel?: (tx: Prisma.TransactionClient, input: {
    organizationId: string
    scopeRef: string
    agentId: string
  }) => Promise<{ channelId: string }>
  /** Who is told when the trigger stops, and where the alert leads: default the organisation's owners. */
  healthRecipients?: (prisma: PrismaClient, trigger: { id: string; organizationId: string; scopeRef: string })
    => Promise<{ userIds: string[]; commsEndpointId: string | null; path: string }>
  /** A person who may read the trigger's page beside an owner: default nobody. */
  readableBy?: (prisma: PrismaClient, input: { actor: AuthorizedActionContext; scopeRef: string }) => Promise<boolean>
}

/**
 * The events whose install differs from the default, by name: a channel's
 * public comments are answered by an agent a manager of the channel put
 * there, and a newsletter's follow-up agent works in its team's own room. An
 * event that keeps the default adds nothing.
 */
export const INTERNAL_EVENT_INSTALL_HOOKS: Readonly<Partial<Record<InternalEventName, InternalEventInstallHooks>>> = {
  [SOCIAL_PAGE_COMMENT_EVENT.name]: socialPageCommentInstallHooks,
  'clients.support_triage': supportInstall,
  'board.issue_arrived': boardIssueArrivedInstallHooks,
  [NEWSLETTER_ACTIVITY_EVENT]: newsletterActivityInstallHooks,
}

/**
 * The event's own install hooks, or none (every default). A fixture a test
 * registered (`registerInternalEventFixture`) brings its own.
 */
export const installHooksFor = (event: InternalEventName): InternalEventInstallHooks =>
  INTERNAL_EVENT_INSTALL_HOOKS[event]
  ?? (internalEventFixtureHooks(event).install as InternalEventInstallHooks | undefined)
  ?? {}
