import type { TFunction } from 'i18next'
import type { AgentAccessScope } from '../../../facades/agent-access/hooks'
import type { PillTone } from '../../primitives/Pill'

/**
 * One reading of a paired agent's scopes and lifecycle, shared by the personal
 * list, the organisation governance list and the credential's own screen. The
 * three spelled the same facts three ways — "read boards" here, "Read boards"
 * there, and a hand-rolled active/expired/revoked ternary in each.
 */

export const SCOPE_ORDER: AgentAccessScope[] = [
  'boards_read',
  'boards_write',
  'documents_read',
  'documents_write',
  'clients_read',
  'clients_write',
  'clients_send',
  'mail_read',
  'website_tools',
  'coding_sessions_read',
  'coding_sessions_execute',
  'agents_read',
  'agents_write',
  'calendar_read',
  'calendar_write',
  'finance_read',
  'finance_write',
]

/** Finance is a platform superuser's pilot: only they are offered its permissions. */
export const FINANCE_SCOPES: readonly AgentAccessScope[] = ['finance_read', 'finance_write']

/**
 * Customer messages, reading live mailboxes, website operations, coding
 * conversation access, creating or changing agents, changing a calendar
 * (a meeting invites its guests) and either Finance permission require the
 * person to choose each permission. Reading and directing work are separate.
 */
export const UNTICKED_SCOPES: readonly AgentAccessScope[] = [
  'clients_send', 'mail_read', 'website_tools', 'coding_sessions_read', 'coding_sessions_execute', 'agents_write',
  'calendar_write', ...FINANCE_SCOPES,
]

export type CredentialLifecycle = 'active' | 'expired' | 'revoked'

/** Whether a credential is still lending an account out, and why not if not. */
export const credentialLifecycle = (credential: {
  expiresAt: string
  revokedAt: string | null
}): CredentialLifecycle => {
  if (credential.revokedAt !== null) return 'revoked'
  return new Date(credential.expiresAt).getTime() <= Date.now() ? 'expired' : 'active'
}

export const credentialTone = (lifecycle: CredentialLifecycle): PillTone =>
  lifecycle === 'active' ? 'success' : 'muted'

export const formatCredentialDate = (value: string, locale: string): string =>
  new Date(value).toLocaleDateString(locale, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })

export const formatLastUsed = (
  value: string | null,
  locale: string,
  t: TFunction<'settings'>,
): string => {
  if (!value) return t('pairedAgents.neverUsed')
  const elapsed = Date.now() - new Date(value).getTime()
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return t('pairedAgents.usedJustNow')
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'always' })
  if (minutes < 60) {
    return t('pairedAgents.usedRelative', { time: relative.format(-minutes, 'minute') })
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return t('pairedAgents.usedRelative', { time: relative.format(-hours, 'hour') })
  }
  const days = Math.floor(hours / 24)
  if (days < 30) {
    return t('pairedAgents.usedRelative', { time: relative.format(-days, 'day') })
  }
  return t('pairedAgents.usedOn', { date: formatCredentialDate(value, locale) })
}

/** What a credential's scopes amount to, in a phrase rather than a list. */
export const describeScopes = (
  scopes: AgentAccessScope[],
  t: TFunction<'settings'>,
): string => {
  const boards = scopes.includes('boards_write')
    ? t('pairedAgents.scopeSummary.boardsWrite')
    : scopes.includes('boards_read')
      ? t('pairedAgents.scopeSummary.boardsRead')
      : null
  const documents = scopes.includes('documents_write')
    ? t('pairedAgents.scopeSummary.documentsWrite')
    : scopes.includes('documents_read')
      ? t('pairedAgents.scopeSummary.documentsRead')
      : null
  const clients = scopes.includes('clients_write')
    ? t('pairedAgents.scopeSummary.clientsWrite')
    : scopes.includes('clients_read')
      ? t('pairedAgents.scopeSummary.clientsRead')
      : null
  const send = scopes.includes('clients_send') ? t('pairedAgents.scopeSummary.clientsSend') : null
  const mail = scopes.includes('mail_read') ? t('pairedAgents.scopeSummary.mailRead') : null
  const website = scopes.includes('website_tools') ? t('pairedAgents.scopeSummary.websiteTools') : null
  const codingRead = scopes.includes('coding_sessions_read') ? t('pairedAgents.scopeSummary.codingSessionsRead') : null
  const codingExecute = scopes.includes('coding_sessions_execute') ? t('pairedAgents.scopeSummary.codingSessionsExecute') : null
  const agents = scopes.includes('agents_write')
    ? t('pairedAgents.scopeSummary.agentsWrite')
    : scopes.includes('agents_read')
      ? t('pairedAgents.scopeSummary.agentsRead')
      : null
  const calendar = scopes.includes('calendar_write')
    ? t('pairedAgents.scopeSummary.calendarWrite')
    : scopes.includes('calendar_read')
      ? t('pairedAgents.scopeSummary.calendarRead')
      : null
  const finance = scopes.includes('finance_write')
    ? t('pairedAgents.scopeSummary.financeWrite')
    : scopes.includes('finance_read')
      ? t('pairedAgents.scopeSummary.financeRead')
      : null
  const labels = [
    boards, documents, clients, send, mail, website, codingRead, codingExecute, agents, calendar, finance,
  ]
    .filter((part): part is string => part !== null)
  return labels.length === 0
    ? t('pairedAgents.scopeSummary.none')
    : labels.join(t('pairedAgents.scopeSummary.separator'))
}
