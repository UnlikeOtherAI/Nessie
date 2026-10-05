import { useTranslation } from 'react-i18next'
import { HoverHint } from '../../primitives/HoverHint'
import { Icon, type IconName } from '../../primitives/icons'
import { Pill, type PillTone } from '../../primitives/Pill'
import type { ListingTrust } from './agent-store-view'

type ListingTrustMarkProps = {
  /** `mark` is a card's 24px icon with its words on demand; `full` is the hero's, with the words beside it. */
  form: 'mark' | 'full'
  trust: ListingTrust
}

const TRUST_ICON: Record<Exclude<ListingTrust, 'none'>, IconName> = {
  organization: 'organisation',
  reviewed: 'shieldCheck',
  team: 'team',
}

const TRUST_TONE: Record<Exclude<ListingTrust, 'none'>, PillTone> = {
  organization: 'muted',
  reviewed: 'success',
  team: 'muted',
}

const TRUST_MARK_COLOUR: Record<Exclude<ListingTrust, 'none'>, string> = {
  organization: 'text-[color:var(--tx3)]',
  reviewed: 'text-[color:var(--success-text)]',
  team: 'text-[color:var(--tx3)]',
}

/**
 * What stands behind a listing. A public one was read by Nessie staff; one
 * shared inside an organisation or a team was only checked automatically, and
 * the words say so — a mark that looked like approval on all three would be the
 * false confidence the store refuses to give.
 */
export const ListingTrustMark = ({ form, trust }: ListingTrustMarkProps) => {
  const { t } = useTranslation('agentStore')
  if (trust === 'none') {
    return form === 'full' ? <Pill tone="muted" uppercase={false}>{t('trust.notListed')}</Pill> : null
  }
  const label = trust === 'reviewed'
    ? t('trust.reviewed')
    : trust === 'organization' ? t('trust.organization') : t('trust.team')
  const help = trust === 'reviewed'
    ? t('trust.reviewedHelp')
    : trust === 'organization' ? t('trust.organizationHelp') : t('trust.teamHelp')

  if (form === 'full') {
    return (
      <span className="inline-flex items-center gap-1.5" data-testid={`listing-trust-${trust}`}>
        <Pill tone={TRUST_TONE[trust]} uppercase={false}>
          <span className="inline-flex items-center gap-1">
            <Icon name={TRUST_ICON[trust]} size="sm" />
            {trust === 'reviewed' ? t('trust.reviewedFull') : label}
          </span>
        </Pill>
      </span>
    )
  }

  return (
    <HoverHint
      className={`h-6 w-6 rounded-full ${TRUST_MARK_COLOUR[trust]}`}
      description={help}
      label={label}
      testId={`listing-trust-${trust}`}
    >
      <Icon name={TRUST_ICON[trust]} size="md" />
    </HoverHint>
  )
}
