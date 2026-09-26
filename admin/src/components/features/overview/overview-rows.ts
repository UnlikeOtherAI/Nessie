import type { AdminOverviewItem, AdminOverviewUncheckable } from '@nessie/schemas'
import type {
  BillingCreditsManagerV1,
  BillingCreditsV1,
} from '@unlikeotherai/billing-statement-protocol'

import { teamScopedPath } from '../../../lib/admin-scope'

/**
 * Admin › Overview's rows: each thing to decide as a sentence, and the one
 * page that acts on it. Pure, so the words and every doorway are tested
 * without a server: the Overview is only worth its row if the row says what
 * is wrong and lands exactly where it is fixed.
 */

export type OverviewTone = 'attention' | 'stopped'

export type OverviewRow = {
  /** What follows from it, or what to do — one sentence. */
  detail: string
  href: string
  id: string
  /** What needs deciding. */
  title: string
  /** `stopped`: something no longer works until somebody acts; `attention`: waiting on a decision. */
  tone: OverviewTone
}

const count = (value: number): string => value.toLocaleString('en-GB')

const things = (value: number, one: string, many: string): string => `${count(value)} ${value === 1 ? one : many}`

/** A team's name, or "A team" when the list of teams has not said. */
export type TeamNames = (teamId: string) => string

export const overviewRow = (item: AdminOverviewItem, teamName: TeamNames): OverviewRow => {
  switch (item.kind) {
    case 'invitations_waiting':
      return {
        detail: item.awaitingApproval > 0
          ? `${count(item.awaitingApproval)} of them ${item.awaitingApproval === 1 ? 'is' : 'are'} waiting for `
            + 'approval in your sign-in provider.'
          : 'Resend or cancel them from People.',
        href: '/admin/people?scope=organisation&tab=pending',
        id: 'invitations',
        title: item.capped
          ? `More than ${things(item.count, 'invitation hasn’t', 'invitations haven’t')} been accepted`
          : `${things(item.count, 'invitation hasn’t', 'invitations haven’t')} been accepted`,
        tone: 'attention',
      }
    case 'schedules_stopped':
      return {
        detail: item.needsSignIn === 0
          ? item.count === 1 ? 'Open it to see why, then run it again.' : 'Open them to see why, then run them again.'
          : item.count === 1
            ? 'It needs somebody to sign in again.'
            : `${count(item.needsSignIn)} of them ${item.needsSignIn === 1 ? 'needs' : 'need'} somebody to sign in again.`,
        href: item.triggerId
          ? `/admin/automations/triggers/${encodeURIComponent(item.triggerId)}`
          : item.needsSignIn === 0 ? '/admin/automations?status=error' : '/admin/automations',
        id: 'schedules',
        title: `${things(item.count, 'schedule has', 'schedules have')} stopped running`,
        tone: 'stopped',
      }
    case 'work_waiting_for_computer':
      return {
        detail: 'The computers its agent may use are offline. Bring one back, or change which it may use.',
        href: `/admin/automations/triggers/${encodeURIComponent(item.triggerId)}#machine-access`,
        id: `waiting:${item.triggerId}`,
        title: `${item.triggerName}: ${things(item.tickets, 'ticket is', 'tickets are')} waiting for a computer`,
        tone: 'stopped',
      }
    case 'shared_mailboxes_signed_out':
      return {
        detail: 'Agents can’t read or send from them until somebody signs in again.',
        href: teamScopedPath('/admin/connections', item.teamId),
        id: `mailboxes:${item.teamId}`,
        title: `${teamName(item.teamId)}: ${things(item.count, 'shared mailbox needs', 'shared mailboxes need')} signing in again`,
        tone: 'stopped',
      }
    case 'company_cloud_browser_needs_attention':
      return {
        detail: 'Agents that browse with the company account can’t until it works again.',
        href: '/admin/connections',
        id: 'cloud-browser',
        title: 'The company cloud browser account needs attention',
        tone: 'stopped',
      }
    case 'automatic_access_needs_reauthorization':
      return {
        detail: 'New people with a verified address aren’t added to their team until it is.',
        href: item.ruleId
          ? `/admin/people?scope=organisation&tab=automatic&automaticMembershipRule=${encodeURIComponent(item.ruleId)}`
          : '/admin/people?scope=organisation&tab=automatic',
        id: 'automatic-access',
        title: `${things(item.count, 'automatic team access rule needs', 'automatic team access rules need')} re-authorising`,
        tone: 'stopped',
      }
    case 'models_disabled_in_use': {
      const where = item.teamId ? `${teamName(item.teamId)}: ` : ''
      const whose = item.teamId ? 'the team' : 'you'
      return {
        detail: 'They keep running until somebody moves them to another model.',
        href: item.teamId ? teamScopedPath('/admin/models', item.teamId) : '/admin/models',
        id: `models:${item.teamId ?? 'organisation'}`,
        title: `${where}${things(item.agents, 'agent still runs', 'agents still run')} on `
          + `${item.models === 1 ? 'a model' : `${count(item.models)} models`} ${whose} turned off`,
        tone: 'attention',
      }
    }
  }
}

const UNCHECKABLE_WORDS: Record<AdminOverviewUncheckable, string> = {
  automatic_access: 'automatic team access',
  invitations: 'invitations',
}

/** What could not be checked, said — so an empty list is never mistaken for "all clear". */
export const uncheckedSentence = (unavailable: readonly AdminOverviewUncheckable[]): string | null => {
  if (unavailable.length === 0) return null
  const words = unavailable.map((kind) => UNCHECKABLE_WORDS[kind])
  const list = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
  return `Your sign-in provider couldn’t be reached, so ${list} couldn’t be checked. Try again in a moment.`
}

/**
 * Credits, from the billing service's own display model: a row only for its
 * billing manager, and only when the balance is spent or overdrawn or
 * automatic top-up needs somebody. The service decides those states; the
 * words beside them are its own.
 */
const isManagerProjection = (credits: BillingCreditsV1): credits is BillingCreditsManagerV1 =>
  credits.viewer.role === 'billing_manager'

export const creditsRow = (credits: BillingCreditsV1 | undefined): OverviewRow | null => {
  if (!credits || !isManagerProjection(credits)) return null
  const balance = credits.credit_balance
  if (balance.state === 'zero' || balance.state === 'debt') {
    return {
      detail: balance.description,
      href: '/admin/billing',
      id: 'credits',
      title: balance.state === 'zero' ? 'Credits have run out' : 'The credit balance is below zero',
      tone: 'stopped',
    }
  }
  const topUp = credits.automatic_top_up
  if (topUp.state === 'requires_action' || topUp.state === 'needs_review') {
    return {
      detail: topUp.description,
      href: '/admin/billing',
      id: 'credits',
      title: 'Automatic top-up needs attention',
      tone: 'attention',
    }
  }
  return null
}
