import { NEWSLETTER_FOLLOW_UP_TOOL_IDS, NEWSLETTER_TOOL_IDS } from '@nessie/runtime'
import {
  NEWSLETTER_ACTIVITY_EVENT,
  NEWSLETTER_FOLLOW_UP_PURPOSE,
  newsletterEffectiveAgent,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  isLiveCommsTeamMember,
  readNewsletterFollowUp,
  type NewsletterScope,
  type NewsletterTeamScope,
} from '@nessie/team-admin'

import { subtractImpliedScopes } from '../execute/disclosure-basis.js'
import { internalEventRunOf } from '../execute/internal-event-run-setup.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { effectiveUserIdOfActor, resolveActingMember, resolveRunTeamId, type ActingMember } from './access.js'

/*
 * Who a newsletter tool acts as, and inside which team
 * (docs/standards/newsletter.md → "Agents", "Who may do what").
 *
 * - **A person behind the run**: the route's own rule, `scopeFor` — the run's
 *   team, while the person is a live Clients member of it, asked of the same
 *   authority the API asks (UOA's live answer where the organisation is bound,
 *   the team's own membership where it is not). Never the session's ambient
 *   team, and nothing of another team: a campaign there is not found.
 * - **A follow-up wake** (`newsletter.activity`) has nobody behind it. It reads
 *   the one campaign its delivery names, in the run's team, while the run's
 *   agent is still that campaign's effective follow-up agent — what the wake
 *   was told about, and more of the same.
 * - **Anything else** reaches nothing, and is never offered the tools.
 */

export const NEWSLETTER_NEEDS_A_PERSON = 'Newsletter tools act for a person, and nobody is behind this run. '
  + 'Ask a person to do it in Clients › Newsletter.'
export const NEWSLETTER_NOT_IN_TEAM = 'The person you act for is not a member of this team\'s Clients, so its '
  + 'newsletters are not theirs to read or change.'

/** Which newsletter tools a run can use, from its actor context alone. */
export type NewsletterRunAccess = 'person' | 'follow_up' | 'none'

export const newsletterRunAccess = (
  actorContext: Pick<AuthorizedActionContext, 'actionContext' | 'actor'>,
): NewsletterRunAccess => {
  if (effectiveUserIdOfActor(actorContext)) return 'person'
  return actorContext.actionContext.purpose === NEWSLETTER_FOLLOW_UP_PURPOSE ? 'follow_up' : 'none'
}

const FOLLOW_UP_HOLDS: ReadonlySet<string> = new Set(NEWSLETTER_FOLLOW_UP_TOOL_IDS)

/** The newsletter tools a run is not offered: all without a person, all but its campaign's reads on a wake. */
export const newsletterWithheldToolIds = (access: NewsletterRunAccess): readonly string[] => {
  if (access === 'person') return []
  return access === 'follow_up' ? NEWSLETTER_TOOL_IDS.filter((id) => !FOLLOW_UP_HOLDS.has(id)) : [...NEWSLETTER_TOOL_IDS]
}

/** The person the run acts for, in the run's team, while they read Clients there. */
export const resolveNewsletterPerson = async (
  context: BuiltinToolRuntimeContext,
): Promise<{ member: ActingMember; scope: NewsletterScope }> => {
  if (!effectiveUserIdOfActor(context.actorContext)) throw new Error(NEWSLETTER_NEEDS_A_PERSON)
  const member = await resolveActingMember(context)
  const entitlements = await resolveRunLiveEntitlements(context.prisma, {
    organizationId: member.organizationId,
    actorContext: context.actorContext,
    uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    userId: member.userId,
  })
  const live = entitlements.kind !== 'denied' && await isLiveCommsTeamMember(context.prisma, {
    organizationId: member.organizationId,
    teamId: member.teamId,
    uoaTeamRoles: entitlements.kind === 'uoa' ? { ...entitlements.teamRoles } : undefined,
    userId: member.userId,
  })
  if (!live) throw new Error(NEWSLETTER_NOT_IN_TEAM)
  return { member, scope: { organizationId: member.organizationId, teamId: member.teamId, userId: member.userId } }
}

/** The campaign a follow-up wake is about, while the run's agent still follows it up; null otherwise. */
const followUpCampaign = async (
  context: BuiltinToolRuntimeContext,
): Promise<{ campaignId: string; scope: NewsletterTeamScope } | null> => {
  const wake = internalEventRunOf(context.actorContext)
  if (wake?.entry.name !== NEWSLETTER_ACTIVITY_EVENT) return null
  const delivery = await context.prisma.agentTriggerDelivery.findUnique({
    where: { id: wake.deliveryId },
    select: { subjectKey: true, trigger: { select: { agentId: true } } },
  })
  if (!delivery?.subjectKey || delivery.trigger.agentId !== context.agentId) return null
  const scope = { organizationId: context.channel.organizationId, teamId: resolveRunTeamId(context) }
  const campaign = await context.prisma.newsletterCampaign.findFirst({
    where: { id: delivery.subjectKey, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { agentId: true, listId: true },
  })
  if (!campaign) return null
  const followUp = await readNewsletterFollowUp(context.prisma, scope, campaign.listId)
  return newsletterEffectiveAgent(campaign, followUp)?.agentId === context.agentId
    ? { campaignId: delivery.subjectKey, scope }
    : null
}

/**
 * The team and campaign a read is of: the person's, for the campaign they
 * name, or a follow-up wake's own campaign. Its team is stamped on the run
 * before anything is read: the campaigns, and the people they went to as the
 * team's CRM records, are that team's to know.
 */
export const resolveNewsletterRead = async (
  context: BuiltinToolRuntimeContext,
  campaignId: string | undefined,
): Promise<{ campaignId: string; scope: NewsletterTeamScope }> => {
  if (newsletterRunAccess(context.actorContext) === 'person') {
    const { scope } = await resolveNewsletterPerson(context)
    if (!campaignId) throw new Error('Name the campaignId; newsletter_campaign_list lists them.')
    stampNewsletterRead(context, scope)
    return { campaignId, scope }
  }
  const wake = await followUpCampaign(context)
  if (!wake) throw new Error(NEWSLETTER_NEEDS_A_PERSON)
  if (campaignId && campaignId !== wake.campaignId) {
    throw new Error(`A follow-up wake reads only its own campaign (campaignId=${wake.campaignId}).`)
  }
  stampNewsletterRead(context, wake.scope)
  return wake
}

/** The team's newsletters entered the run: what it writes beyond that team carries the team's basis. */
export const stampNewsletterRead = (context: BuiltinToolRuntimeContext, scope: NewsletterTeamScope): void => {
  context.consumedSources?.add({ scopeType: 'team', scopeId: scope.teamId })
}

export const NEWSLETTER_RESTRICTED_SOURCES = 'Not written: this run read material that not everyone in the team '
  + 'may read, and a newsletter is the whole team\'s, and its list\'s once sent. Write it from what the team may '
  + 'read, or ask the person to add it themselves.'

/**
 * A newsletter write makes what the run holds readable to the whole team,
 * and to a list's inboxes once a person sends it, and it carries no basis of
 * its own: everything the run consumed must already be the team's or the
 * organisation's to read. The ticket writes' rule for their project
 * (`assertProjectWriteDestination`), for the team.
 */
export const assertNewsletterWriteDestination = (
  context: BuiltinToolRuntimeContext,
  scope: NewsletterTeamScope,
): void => {
  const beyond = subtractImpliedScopes(context.consumedSources?.list() ?? [], [
    { scopeId: scope.organizationId, scopeType: 'organization' },
    { scopeId: scope.teamId, scopeType: 'team' },
  ])
  if (beyond.length > 0) throw new Error(NEWSLETTER_RESTRICTED_SOURCES)
}
