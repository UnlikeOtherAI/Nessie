import type { CommsContactChannel } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { CommsProviderMark } from '../../../shared/CommsProviderMark'
import { providerChannels } from './contact-presentation'

const MAX_MARKS = 4

/**
 * Where a person reaches us: one mark per network, newest first, each named
 * for its network and titled with the accounts it came through; past four,
 * the rest are counted (surfaces.md §2, Channels).
 */
export const ProviderMarks = ({ channels }: { channels: CommsContactChannel[] }) => {
  const { t } = useTranslation('comms')
  const marks = providerChannels(channels)
  const rest = marks.length - MAX_MARKS
  return (
    <span className="inline-flex items-center gap-1.5">
      {marks.slice(0, MAX_MARKS).map((mark) => (
        <span
          aria-label={t(`providers.${mark.provider}`)}
          className="inline-flex"
          key={mark.provider}
          role="img"
          title={mark.endpoints.join(', ') || t(`providers.${mark.provider}`)}
        >
          <CommsProviderMark provider={mark.provider} size={14} />
        </span>
      ))}
      {rest > 0 ? <span className="text-xs tabular-nums text-[color:var(--tx3)]">{`+${rest}`}</span> : null}
    </span>
  )
}
