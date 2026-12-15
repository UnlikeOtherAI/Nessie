import { useTranslation } from 'react-i18next'
import { MailboxConnectionForm } from '../mailbox-connections/MailboxConnectionForm'
import { ConnectCardShell } from './QueryChatCard'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const hasEmailAccountConnectCard = (
  metadata: Record<string, unknown> | undefined,
): boolean => {
  const card = metadata?.card
  return isRecord(card) && card.kind === 'email_account_connect'
}

export const readEmailAccountConnectScope = (
  metadata: Record<string, unknown> | undefined,
): 'user' | 'team' | null => {
  if (!hasEmailAccountConnectCard(metadata)) return null
  const card = metadata?.card as Record<string, unknown>
  return card.scope === 'team' ? 'team' : 'user'
}

/**
 * Chat doorway only. The modal itself is the same address-first component used
 * by Settings, so discovery, OAuth redirects and secret entry have one owner.
 */
export const EmailAccountConnectCard = ({
  metadata,
}: {
  metadata: Record<string, unknown> | undefined
}) => {
  const { t } = useTranslation('channels')
  const scope = readEmailAccountConnectScope(metadata)
  if (!scope) return null
  const shared = scope === 'team'

  return (
    <ConnectCardShell
      description={t('emailConnect.description')}
      eyebrow={t('emailConnect.heading')}
      title={shared ? t('emailConnect.sharedTitle') : t('emailConnect.personalTitle')}
    >
      <MailboxConnectionForm scope={scope} />
    </ConnectCardShell>
  )
}
