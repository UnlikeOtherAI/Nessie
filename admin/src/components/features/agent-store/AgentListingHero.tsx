import type { AgentListingDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Button } from '../../primitives/Button'
import { CatalogueHero } from '../apps/CatalogueChrome'
import { ListingAvatar } from './ListingAvatar'
import { ListingTrustMark } from './ListingTrustMark'
import { useStoreDates } from './agent-store-dates'
import { listingDetailTrust } from './agent-store-view'

type AgentListingHeroProps = {
  listing: AgentListingDetail
  /** A version returned to the publisher is neither awaiting review nor approved. */
  showTrust?: boolean
  /** Absent on a reviewer's reading of a submission: nobody adds from there. */
  onInstall?: () => void
}

export const AgentListingHero = ({ listing, onInstall, showTrust = true }: AgentListingHeroProps) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const listed = listing.status === 'listed'
  const line = [
    listing.publishedAt && listing.publisherName ? t('listing.publishedBy', { name: listing.publisherName }) : null,
    listing.version !== null && listing.publishedAt
      ? t('listing.versionLine', { date: dates.date(listing.publishedAt), number: listing.version })
      : null,
  ].filter(Boolean).join(' · ')

  return (
    <CatalogueHero
      badges={showTrust ? <ListingTrustMark form="full" trust={listingDetailTrust(listing)} /> : null}
      description={listing.description || listing.summary}
      descriptionClassName="whitespace-pre-line"
      leading={(
        <ListingAvatar
          avatarUrl={listing.avatarUrl}
          backgroundColor={listing.avatarBackgroundColor}
          name={listing.name}
          size={64}
        />
      )}
      stackOnMobile
      subtitle={(
        <>
          {listing.role ? <p className="text-sm text-[color:var(--tx2)]">{listing.role}</p> : null}
          {line ? <p className="text-xs text-[color:var(--tx3)]" data-testid="agent-listing-line">{line}</p> : null}
        </>
      )}
      testId="agent-listing-hero"
      title={listing.name}
    >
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
                <Button
                  data-testid="agent-listing-add"
                  disabled={!listing.viewer.canInstall}
                  onClick={onInstall}
                  variant={listing.installs.length > 0 ? 'secondary' : 'primary'}
                >
                  {listing.installs.length > 0 ? t('listing.addAnother') : t('listing.addToTeam')}
                </Button>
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
    </CatalogueHero>
  )
}
