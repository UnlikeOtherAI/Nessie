import type {
  AccountPurpose,
  AccountRecord,
  AccountStatusWord,
} from '@nessie/schemas'

import type { PillTone } from '../../primitives/Pill'
import i18n from '../../../i18n/i18n'

/**
 * How an account is said on screen. The status words and their sentences
 * come from the server's one status mapper; this only turns a word into its
 * label and tone, so a mailbox, a Google account and an AI plan that stopped
 * for the same reason read the same everywhere.
 */

export const statusWordLabel = (word: AccountStatusWord): string =>
  i18n.t(`accountsPresentation.status${({
    connected: 'Connected', error: 'Error', needs_attention: 'Attention', not_finished: 'NotFinished', turned_off: 'Off',
  } satisfies Record<AccountStatusWord, string>)[word]}`, { ns: 'settingsConnections' })

export const STATUS_WORD_TONE: Record<AccountStatusWord, PillTone> = {
  connected: 'success',
  error: 'danger',
  needs_attention: 'warning',
  not_finished: 'accent',
  turned_off: 'muted',
}

/** "N agents may use this", or the account's own rule in words where it is not a list. */
export const agentsSummary = (account: Pick<AccountRecord, 'agents' | 'kind' | 'owner'>): string => {
  const { agents } = account
  const count = agents.count ?? 0
  switch (agents.rule) {
    case 'listed':
      return count === 0
        ? account.kind === 'mailbox' && account.owner.kind === 'team'
          ? i18n.t('accountsPresentation.sharedMailboxSetup', { ns: 'settingsConnections' })
          : i18n.t('accountsPresentation.noAgentMayUse', { ns: 'settingsConnections' })
        : count === 1
          ? i18n.t('accountsPresentation.oneAgentMayUse', { ns: 'settingsConnections' })
          : i18n.t('accountsPresentation.agentsMayUse', { ns: 'settingsConnections', count })
    case 'requester':
      return i18n.t('accountsPresentation.anyAgent', { ns: 'settingsConnections' })
    case 'assigned_agents':
      return count === 0
        ? i18n.t('accountsPresentation.noAgentRuns', { ns: 'settingsConnections' })
        : count === 1
          ? i18n.t('accountsPresentation.oneAgentRuns', { ns: 'settingsConnections' })
          : i18n.t('accountsPresentation.agentsRun', { ns: 'settingsConnections', count })
    case 'browser_grant':
      return i18n.t('accountsPresentation.cloudAgents', { ns: 'settingsConnections' })
    case 'not_used':
      return i18n.t('accountsPresentation.unused', { ns: 'settingsConnections' })
  }
}

/**
 * An account's own page: under Your settings for a person's own account, under
 * Company connections for a team's or the company's.
 */
export const accountPagePath = (account: Pick<AccountRecord, 'id' | 'scope'> & Partial<Pick<AccountRecord, 'kind' | 'service'>>): string =>
  account.scope === 'person'
    ? account.kind === 'comms' && account.service === 'google'
      ? `/settings/google/${account.id}` : `/settings/accounts/${account.id}`
    : `/admin/connections/${account.id}`

/** Connected accounts' tab for each purpose; a person's own apps have a tab of their own. */
export const purposeLabel = (purpose: AccountPurpose): string => {
  const key = ({
    ai: 'Ai', apps: 'Apps', browsers: 'Browsers', chat: 'Chat', mail: 'Mail', tickets: 'Tickets',
  } satisfies Record<AccountPurpose, string>)[purpose]
  return i18n.t(`accountsPresentation.purpose${key}`, { ns: 'settingsConnections' })
}

/** Who an account belongs to, said for a row that is not the viewer's own. */
export const ownerLine = (account: Pick<AccountRecord, 'owner'>): string | null => {
  switch (account.owner.kind) {
    case 'team':
      return i18n.t('accountsPresentation.sharedWith', { ns: 'settingsConnections', name: account.owner.name })
    case 'organisation':
      return i18n.t('accountsPresentation.wholeCompany', { ns: 'settingsConnections' })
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
      if ((account.agents.count ?? 0) > 0) return i18n.t('accountsPresentation.connected', { ns: 'settingsConnections' })
      return account.owner.kind === 'team'
        ? i18n.t('accountsPresentation.teamMailbox', { ns: 'settingsConnections' })
        : i18n.t('accountsPresentation.mailbox', { ns: 'settingsConnections' })
    case 'requester':
      return i18n.t('accountsPresentation.requester', { ns: 'settingsConnections' })
    case 'assigned_agents':
      return (account.agents.count ?? 0) > 0
        ? i18n.t('accountsPresentation.connected', { ns: 'settingsConnections' })
        : i18n.t('accountsPresentation.ownedAgent', { ns: 'settingsConnections' })
    case 'browser_grant':
      return i18n.t('accountsPresentation.browser', { ns: 'settingsConnections' })
    case 'not_used':
      return account.kind === 'tickets'
        ? i18n.t('accountsPresentation.tickets', { ns: 'settingsConnections' })
        : i18n.t('accountsPresentation.automation', { ns: 'settingsConnections' })
  }
}
