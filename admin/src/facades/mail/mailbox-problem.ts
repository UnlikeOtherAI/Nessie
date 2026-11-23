import type { ConnectedMailAccountRecord } from '@nessie/schemas'
import type { TFunction } from 'i18next'

/**
 * Why a mailbox cannot be read right now, each with the one thing that fixes
 * it: an expired sign-in is reconnected, a switched-off mailbox and a Gmail
 * account without the read permission are answered in its settings.
 */
export type MailboxProblem = 'no-access' | 'off' | 'reconnect'

export const mailboxProblem = (
  account: Pick<ConnectedMailAccountRecord, 'canRead' | 'status'>,
): MailboxProblem | null =>
  account.canRead ? null
    : account.status === 'needs_reauthorization' ? 'reconnect'
      : account.status === 'disabled' ? 'off'
        : 'no-access'

type MailT = TFunction<'mailConnections'>

/** The problem in two or three words, beside a mailbox's name. */
export const mailboxProblemStatus = (problem: MailboxProblem, t: MailT): string =>
  problem === 'reconnect' ? t('mail.statusReconnect')
    : problem === 'off' ? t('mail.statusDisabled')
      : t('mail.statusNoAccess')

/** The problem as a sentence, where the mailbox's mail would be. */
export const mailboxProblemSentence = (problem: MailboxProblem, t: MailT): string =>
  problem === 'reconnect' ? t('mail.needReconnect')
    : problem === 'off' ? t('mail.accessOff')
      : t('mail.unavailable')

/** The button that fixes it. Both open the mailbox's own settings. */
export const mailboxProblemAction = (problem: MailboxProblem, t: MailT): string =>
  problem === 'reconnect' ? t('mail.reconnect') : t('mail.checkMailboxSettings')
