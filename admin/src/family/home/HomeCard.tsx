import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FamLink } from '@nessie/family-ui'

import { useOpenRoute } from '../../navigation/useOpenRoute'
import { FamilyButton, FamilyCard } from '../shell'

/** A card's heading link ("Whole week", "Open"): a plain word that opens the section it belongs to. */
export const HomeCardLink = ({ label, testId, to }: { label: string; testId: string; to: string }) => {
  const openRoute = useOpenRoute()
  return (
    <FamLink data-testid={testId} onClick={() => void openRoute(to)}>{label}</FamLink>
  )
}

/**
 * One Home card. Each loads and fails by itself: while its read is on its way
 * it says so quietly, and a read that failed says the card could not load,
 * with Try again, so one failure never blanks Home.
 */
export const HomeCard = ({ action, children, className, failed, loading, onRetry, testId, title }: {
  action?: ReactNode
  children?: ReactNode
  className?: string
  failed?: boolean
  loading?: boolean
  onRetry?: () => void
  testId: string
  title?: string
}) => {
  const { t } = useTranslation('family-home')
  return (
    <div className="fhome-card-slot" data-testid={testId}>
      <FamilyCard action={action} className={['fhome-card', className].filter(Boolean).join(' ')} title={title}>
        {failed ? (
          <div className="fhome-card-failed" role="alert">
            <p className="fam-quiet">{t('card.failed')}</p>
            {onRetry ? (
              <FamilyButton data-testid={`${testId}-retry`} onClick={onRetry} size="compact" tone="quiet">{t('card.retry')}</FamilyButton>
            ) : null}
          </div>
        ) : loading ? <p className="fam-quiet" role="status">{t('card.loading')}</p> : children}
      </FamilyCard>
    </div>
  )
}
