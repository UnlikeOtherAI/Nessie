import {
  mailAutomationTeamSettings, resolveMailAutomationRecipients, type ArrivalWatchSource,
} from '@nessie/schemas'
import { commsMailSyncEnabled, mailAutomationAgentAuthorized } from '@nessie/team-admin'

import type { ActingMember } from './pa-tools/access.js'
import type { BuiltinToolRuntimeContext } from './tool-types.js'

/**
 * Which of the person's own accounts a watch listens on, refused in words
 * when no arrival from it could ever reach this assistant
 * (docs/standards/arrival-watches.md). Only personal accounts: a shared
 * mailbox's arrivals belong to its readers, not to one person's assistant.
 */

export type WatchAccount = { kind: 'provider' | 'mailbox' | 'slack'; id: string; label: string }

const PROVIDER_LABELS: Record<string, string> = { google: 'Gmail', microsoft: 'Outlook', slack: 'Slack' }

const choose = (accounts: WatchAccount[], accountId: string | undefined, noun: string): WatchAccount => {
  if (accountId) {
    const chosen = accounts.find((account) => account.id === accountId)
    if (!chosen) throw new Error(`accountId ${accountId} is not one of your ${noun}s here. `
      + `Yours: ${accounts.map((account) => `${account.label} (accountId=${account.id})`).join('; ') || 'none'}.`)
    return chosen
  }
  if (accounts.length === 1) return accounts[0]!
  if (accounts.length === 0) throw new Error(`No ${noun} of yours is connected in this team. `
    + 'Connect one under Settings › Accounts, then ask again.')
  throw new Error(`Which ${noun}? Pass accountId: `
    + `${accounts.map((account) => `${account.label} (accountId=${account.id})`).join('; ')}.`)
}

export const resolveWatchAccount = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  source: ArrivalWatchSource,
  accountId: string | undefined,
): Promise<WatchAccount> => {
  const { organizationId, teamId, userId } = member
  if (source === 'slack') {
    const rows = await context.prisma.commsConnection.findMany({
      where: { organizationId, teamId, ownerUserId: userId, provider: 'slack', status: 'active' },
      select: { id: true, externalUserId: true }, orderBy: { createdAt: 'asc' },
    })
    return choose(rows.map((row) => ({ kind: 'slack', id: row.id, label: 'Slack' })), accountId, 'Slack workspace')
  }
  const [providers, mailboxes] = await Promise.all([
    context.prisma.commsConnection.findMany({
      where: { organizationId, teamId, ownerUserId: userId, status: 'active', provider: { in: ['google', 'microsoft'] } },
      select: { id: true, provider: true, externalUserId: true, grantedScopes: true, disabledCapabilities: true,
        mailAutomationSettings: true },
      orderBy: { createdAt: 'asc' },
    }),
    context.prisma.mailboxConnection.findMany({
      where: { organizationId, ownerUserId: userId, teamId: null, status: 'active', clientsOnly: false },
      select: { id: true, address: true, mailAutomationSettings: true }, orderBy: { createdAt: 'asc' },
    }),
  ])
  const settings = new Map<string, unknown>()
  const accounts: WatchAccount[] = [
    ...providers.filter(commsMailSyncEnabled).map((row) => {
      settings.set(row.id, row.mailAutomationSettings)
      return { kind: 'provider' as const, id: row.id,
        label: `${PROVIDER_LABELS[row.provider] ?? row.provider} ${row.externalUserId}` }
    }),
    ...mailboxes.map((row) => {
      settings.set(row.id, row.mailAutomationSettings)
      return { kind: 'mailbox' as const, id: row.id, label: row.address }
    }),
  ]
  const account = choose(accounts, accountId, 'email account')
  const accountPage = `/settings/accounts/${account.kind === 'provider' ? 'comms' : 'mailbox'}:${account.id}`
  // The assistant reads the arrival when it wakes; without mail access none is ever routed to it.
  if (!await mailAutomationAgentAuthorized(context.prisma, {
    accountId: account.id, source: account.kind === 'provider' ? 'provider' : 'mailbox', organizationId,
    teamId, ownerUserId: userId, agentId: context.agentId, uoaMembershipVerified: member.uoaMembershipVerified,
  })) {
    throw new Error(`I can't read ${account.label} yet, so no reply there would reach me. `
      + `The person can give me access on [${account.label}](${accountPage}); then ask again.`)
  }
  // An assistant that already answers every new Inbox email there wakes for each one;
  // a watch beside that would never be the one to fire.
  const stored = settings.get(account.id)
  const inboxFolderId = mailAutomationTeamSettings(stored, teamId)?.inboxFolderId ?? 'INBOX'
  if (resolveMailAutomationRecipients(stored, teamId, [inboxFolderId], { inboxFolderId }).includes(context.agentId)) {
    throw new Error(`I already read every new email in ${account.label}'s Inbox, so I will see the reply there. `
      + `To have only this one reach me, set Inbox to No action on [${account.label}](${accountPage}).`)
  }
  return account
}
