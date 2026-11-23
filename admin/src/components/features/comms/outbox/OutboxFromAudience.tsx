import { Lock, Users } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useSessionTeam } from '../../../../facades/projects/hooks'
import type { OutboxItem } from '../../../../facades/comms/outbox-model'

/**
 * Who can read the account a message leaves from, beside From: Only you for a
 * personal channel, Shared with the team for a team one. It describes the
 * item's own sender, so it is hidden while a reviewer picks another one.
 */
export const useOutboxFromAudience = (item: OutboxItem, senderId: string): string | undefined => {
  const { t } = useTranslation('comms')
  const team = useSessionTeam()
  if (!item.fromAudience || senderId !== item.endpointId) return undefined
  return item.fromAudience === 'personal'
    ? t('audience.onlyYou')
    : t('audience.sharedWithTeam', { team: team?.name ?? '' })
}

export const OutboxFromAudiencePill = ({ audience, label }: {
  audience: OutboxItem['fromAudience']
  label: string
}) => {
  const Icon = audience === 'personal' ? Lock : Users
  return (
    <span className="comms-audience-pill shrink-0" data-testid="outbox-from-audience">
      <Icon aria-hidden className="h-3 w-3" strokeWidth={2} />
      {label}
    </span>
  )
}
