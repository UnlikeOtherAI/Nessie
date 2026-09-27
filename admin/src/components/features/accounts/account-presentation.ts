import type {
  AccountAgentsSummary,
  AccountPurpose,
  AccountRecord,
  AccountStatusWord,
} from '@nessie/schemas'

import type { PillTone } from '../../primitives/Pill'

/**
 * How an account is said on screen. The status words and their sentences
 * come from the server's one status mapper; this only turns a word into its
 * label and tone, so a mailbox, a Google account and an AI plan that stopped
 * for the same reason read the same everywhere.
 */

export const STATUS_WORD_LABEL: Record<AccountStatusWord, string> = {
  connected: 'Connected',
  error: 'Error',
  needs_attention: 'Needs attention',
  not_finished: 'Not finished',
  turned_off: 'Turned off',
}

export const STATUS_WORD_TONE: Record<AccountStatusWord, PillTone> = {
  connected: 'success',
  error: 'danger',
  needs_attention: 'warning',
  not_finished: 'accent',
  turned_off: 'muted',
}

/** "N agents may use this", or the account's own rule in words where it is not a list. */
export const agentsSummary = (agents: AccountAgentsSummary): string => {
  const count = agents.count ?? 0
  switch (agents.rule) {
    case 'listed':
      return count === 0 ? 'No agent may use this yet' : count === 1 ? '1 agent may use this' : `${count} agents may use this`
    case 'requester':
      return 'Any agent you talk to'
    case 'owned_agents':
      return count === 0 ? 'No agent runs on this yet' : count === 1 ? '1 agent runs on this' : `${count} agents run on this`
    case 'browser_grant':
      return 'Agents given the cloud browser'
    case 'not_used':
      return 'Not used by agents'
  }
}

/**
 * An account's own page: under Your settings for a person's own account, under
 * Company connections for a team's or the company's.
 */
export const accountPagePath = (account: Pick<AccountRecord, 'id' | 'scope'>): string =>
  account.scope === 'person' ? `/settings/accounts/${account.id}` : `/admin/connections/${account.id}`

/** Connected accounts' tab for each purpose; a person's own apps have a tab of their own. */
export const PURPOSE_LABEL: Record<AccountPurpose, string> = {
  ai: 'AI plans',
  apps: 'Apps',
  browsers: 'Browsers',
  chat: 'Chat',
  mail: 'Mail and calendar',
  tickets: 'Tickets and code',
}

/** Who an account belongs to, said for a row that is not the viewer's own. */
export const ownerLine = (account: Pick<AccountRecord, 'owner'>): string | null => {
  switch (account.owner.kind) {
    case 'team':
      return `Shared with ${account.owner.name}`
    case 'organisation':
      return 'The whole company'
    case 'person':
      return account.owner.isViewer ? null : account.owner.displayName
  }
}

/**
 * The line a connection's finishing screen ends with: what is still missing
 * before an agent can use it, never a bare "Connected".
 */
export const nextStepSentence = (
  account: Pick<AccountRecord, 'agents' | 'kind' | 'owner' | 'status'>,
): string => {
  if (account.status.word !== 'connected') return account.status.sentence
  switch (account.agents.rule) {
    case 'listed':
      if ((account.agents.count ?? 0) > 0) return 'Connected.'
      return account.owner.kind === 'team'
        ? 'Connected. Choose which shared agent may use this mailbox.'
        : 'Connected. Choose which agents may use this mailbox.'
    case 'requester':
      return 'Connected. Your agents can use it when you ask them, once their tools for it are on.'
    case 'owned_agents':
      return (account.agents.count ?? 0) > 0
        ? 'Connected.'
        : 'Connected. Choose it as the model of an agent you own for that agent to run on it.'
    case 'browser_grant':
      return 'Connected. An agent uses it once an organisation owner gives it the cloud browser.'
    case 'not_used':
      return account.kind === 'tickets'
        ? 'Connected. Bring its boards into a project from that project’s settings.'
        : 'Connected. What it imports can wake an automation.'
  }
}
