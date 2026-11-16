import type { AgentListingDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { ListingAvatar } from './ListingAvatar'
import { ListingTrustMark } from './ListingTrustMark'
import { useStoreDates } from './agent-store-dates'
import { listingDetailTrust } from './agent-store-view'

type AgentListingHeroProps = {
  listing: AgentListingDetail
  /** Absent on a reviewer's reading of a submission: nobody hires from there. */
  onInstall?: () => void
}

/**
 * The hero answers "what is this, who stands behind it, and what happens if I
 * hire it" — the agent's picture, what it does, its trust mark in words, its
 * version, and one control. It stands above the tabs, so that control is on
 * every tab.
 */
export const AgentListingHero = ({ listing, onInstall }: AgentListingHeroProps) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const listed = listing.status === 'listed'
  const line = [
    listing.publisherName ? t('listing.publishedBy', { name: listing.publisherName }) : null,
    listing.version !== null && listing.publishedAt
      ? t('listing.versionLine', { date: dates.date(listing.publishedAt), number: listing.version })
      : null,
  ].filter(Boolean).join(' · ')

  return (
    <section
      className="rounded-[var(--radius-xl)] border border-[color:var(--line)] bg-[color:var(--panel)] p-6 sm:p-8"
      data-testid="agent-listing-hero"
    >
      <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:gap-5">
        <ListingAvatar
          avatarUrl={listing.avatarUrl}
          backgroundColor={listing.avatarBackgroundColor}
          name={listing.name}
          size={64}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {/* h2: the screen's one h1 is the ScreenHeader's title. */}
            <h2 className="min-w-0 text-2xl font-semibold text-[color:var(--tx)]">{listing.name}</h2>
            <ListingTrustMark form="full" trust={listingDetailTrust(listing)} />
          </div>
          {listing.role ? <p className="text-sm text-[color:var(--tx2)]">{listing.role}</p> : null}
          {line ? <p className="text-xs text-[color:var(--tx3)]" data-testid="agent-listing-line">{line}</p> : null}

          <p
            className={[
              'mt-2 max-w-2xl whitespace-pre-line border-t border-[color:var(--sep)] pt-4',
              'text-sm leading-6 text-[color:var(--tx2)]',
            ].join(' ')}
          >
            {listing.description || listing.summary}
          </p>

          {onInstall ? (
            <div className="mt-3 flex flex-col gap-2" data-testid="agent-listing-control">
              {!listed ? (
                <p className="text-sm text-[color:var(--tx3)]" data-testid="agent-listing-not-listed">
                  {t('listing.notListedNotice')}
                </p>
              ) : (
                <>
                  {listing.installs.length > 0 ? (
                    <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-listing-installs">
                      {t('listing.inTeamAs')}{' '}
                      {listing.installs.map((install, index) => (
                        <span key={install.agentId}>
                          {index > 0 ? ', ' : ''}
                          <Link
                            className="font-medium text-[color:var(--lnk)] underline"
                            to={`/admin/agents/${install.agentId}`}
                          >
                            {install.agentName}
                          </Link>
                        </span>
                      ))}
                    </p>
                  ) : null}
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      className={listing.installs.length > 0
                        ? 'admin-button admin-button-secondary'
                        : 'admin-button admin-button-primary'}
                      data-testid="agent-listing-add"
                      disabled={!listing.viewer.canInstall}
                      onClick={onInstall}
                      type="button"
                    >
                      {listing.installs.length > 0 ? t('listing.addAnother') : t('listing.addToTeam')}
                    </button>
                    {!listing.viewer.canInstall ? (
                      <span className="text-xs text-[color:var(--tx3)]" data-testid="agent-listing-refused">
                        {t('listing.cannotCreate')}
                      </span>
                    ) : null}
                  </div>
                </>
              )}
              {listing.installCount !== null ? (
                <p className="text-xs text-[color:var(--tx3)]" data-testid="agent-listing-install-count">
                  {t('card.addedBy', { count: listing.installCount })}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  )
}
