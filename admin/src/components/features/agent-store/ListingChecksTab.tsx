import type { AgentListingDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../primitives/icons'
import { useStoreDates } from './agent-store-dates'
import { findingSentenceKey } from './publish/publish-view'

type ListingChecksTabProps = {
  listing: AgentListingDetail
  reviewOutcome?: string
  /** Opens What's inside on one item — where a kept finding can be read in its text. */
  onOpenItem: (itemId: string) => void
  onReadInstructions: () => void
}

/**
 * What was checked, what was not, and what that means. Dates and words — never
 * a score, and never the word "safe": a listing written to pass a check passes
 * it, so the last thing this tab says is always to read the instructions.
 */
export const ListingChecksTab = ({ listing, onOpenItem, onReadInstructions, reviewOutcome }: ListingChecksTabProps) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const { checks } = listing
  const review = (() => {
    if (checks.reviewedAt) return t('listing.reviewedOn', { date: dates.date(checks.reviewedAt) })
    if (listing.audience === 'global') return reviewOutcome ?? t('trust.pendingFull')
    return listing.audience === 'team' ? t('listing.notReviewedTeam') : t('listing.notReviewedOrganization')
  })()
  const checked = [
    t('listing.checkHidden'),
    t('listing.checkSecrets'),
    t('listing.checkLinks'),
    t('listing.checkNames'),
    t('listing.checkInstaller'),
    t('listing.checkIntent'),
  ]

  return (
    <div className="grid max-w-2xl gap-6" data-testid="listing-checks">
      <section>
        <h3 className="mb-3 text-sm font-semibold text-[color:var(--tx)]" data-testid="listing-checked-on">
          {checks.checkedAt ? t('listing.checkedOn', { date: dates.date(checks.checkedAt) }) : t('listing.notChecked')}
        </h3>
        <ul className="grid gap-2">
          {checked.map((line) => (
            <li className="flex items-start gap-2 text-sm text-[color:var(--tx2)]" key={line}>
              <span className="mt-0.5 shrink-0 text-[color:var(--success-text)]"><Icon name="check" size="sm" /></span>
              {line}
            </li>
          ))}
        </ul>
      </section>

      <p className="text-sm text-[color:var(--tx2)]" data-testid="listing-reviewed">{review}</p>

      {checks.kept.length > 0 ? (
        <section data-testid="listing-kept">
          <p className="text-sm text-[color:var(--tx2)]">{t('listing.kept', { count: checks.kept.length })}</p>
          <ul className="mt-2 grid gap-1 text-sm text-[color:var(--tx3)]">
            {checks.kept.map((entry) => (
              <li key={`${entry.itemId}-${entry.detector}`}>
                <button
                  className="text-left text-[color:var(--lnk)] underline pointer-coarse:min-h-11"
                  data-testid="listing-kept-item"
                  onClick={() => onOpenItem(entry.itemId)}
                  type="button"
                >
                  {entry.itemTitle}
                </button>
                {' — '}{t(`finding.${findingSentenceKey(entry.detector, 'reader')}`)}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="border-t border-[color:var(--sep)] pt-5">
        <p className="text-sm font-medium text-[color:var(--tx)]" data-testid="listing-not-guarantee">
          {t('listing.notGuarantee')}
        </p>
        <button
          className="admin-button admin-button-secondary mt-3"
          data-testid="listing-read-instructions"
          onClick={onReadInstructions}
          type="button"
        >
          {t('listing.readInstructions')}
        </button>
      </div>
    </div>
  )
}
