import type { AgentListingSummary } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { prewarmRowHandlers, usePrewarm } from '../../../navigation/prewarm'
import { CatalogueHighlight } from '../../shared/catalogue/CatalogueHighlight'
import {
  CATALOGUE_CARD_ACTION_CLASS,
  CATALOGUE_CARD_CLASS,
  CATALOGUE_CARD_LINK_CLASS,
} from '../../shared/catalogue/catalogue-grid'
import { useInstallDialogRoute } from './useInstallDialogRoute'
import { InstallListingDialog } from './InstallListingDialog'
import { ListingAvatar } from './ListingAvatar'
import { ListingTrustMark } from './ListingTrustMark'
import { agentListingHref, listingCountParts, listingTrust } from './agent-store-view'

type AgentListingCardProps = {
  listing: AgentListingSummary
  /** The live search term, so the matched run can be marked in place. */
  query?: string
}

/**
 * One agent on the store's shelf: who it is, what it does, what it already
 * knows, what stands behind it, and the one control. The same tile as an app's
 * card — a shelf reads as a shelf only while every tile has the same shape.
 */
export const AgentListingCard = ({ listing, query = '' }: AgentListingCardProps) => {
  const { t } = useTranslation('agentStore')
  const [installOpen, setInstallOpen] = useInstallDialogRoute(listing.slug)
  const prewarm = usePrewarm()
  const href = agentListingHref(listing.slug)
  const knows = useListingKnowledge()(listing)
  return (
    <article
      className={CATALOGUE_CARD_CLASS}
      data-installed={listing.installedHere ? 'true' : 'false'}
      data-testid={`agent-listing-card-${listing.slug}`}
    >
      <div className="flex items-start gap-3">
        <ListingAvatar
          avatarUrl={listing.avatarUrl}
          backgroundColor={listing.avatarBackgroundColor}
          name={listing.name}
          size={48}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {/* A stretched link: one tab stop for the whole tile, while the
              footer action and the trust mark stay their own controls. */}
          <Link
            className={CATALOGUE_CARD_LINK_CLASS}
            data-testid="agent-listing-card-open"
            to={href}
            {...prewarmRowHandlers(prewarm, href)}
          >
            <CatalogueHighlight query={query} text={listing.name} />
          </Link>
          {listing.role ? (
            <span className="truncate text-[11px] leading-4 text-[color:var(--tx3)]">{listing.role}</span>
          ) : null}
        </div>
        <span className="relative z-[var(--layer-stack)] -mr-1 -mt-1 shrink-0">
          <ListingTrustMark form="mark" trust={listingTrust(listing.audience)} />
        </span>
      </div>

      <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-5 text-[color:var(--tx2)]">
        <CatalogueHighlight query={query} text={listing.summary} />
      </p>

      {/* Hidden in the two-column phone grid, where a card is too narrow to
          carry it without pushing the footers out of alignment. */}
      <p className="hidden truncate text-xs text-[color:var(--tx3)] sm:block" data-testid="agent-listing-card-knows">
        {knows}
      </p>

      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        <div className="min-w-0">
          {listing.installedHere ? (
            <span
              className="inline-flex items-center gap-1.5 truncate text-xs text-[color:var(--tx3)]"
              data-testid="agent-listing-card-state"
            >
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-[color:var(--success-text)]" />
              {t('card.inThisTeam')}
            </span>
          ) : listing.installCount !== null ? (
            <span className="truncate text-xs text-[color:var(--tx3)]" data-testid="agent-listing-card-state">
              {t('card.addedBy', { count: listing.installCount })}
            </span>
          ) : null}
        </div>
        {listing.installedHere ? (
          <Link
            className={`${CATALOGUE_CARD_ACTION_CLASS.secondary} relative z-[var(--layer-stack)]`}
            data-testid="agent-listing-card-action"
            to={href}
          >
            {t('card.open')}
          </Link>
        ) : (
          // Adding stays on this page: the dialog is the listing's own, so
          // pressing it never leaves the shelf.
          <button
            className={`${CATALOGUE_CARD_ACTION_CLASS.primary} relative z-[var(--layer-stack)]`}
            data-testid="agent-listing-card-action"
            onClick={() => setInstallOpen(true)}
            type="button"
          >
            {t('card.add')}
          </button>
        )}
      </div>

      <InstallListingDialog
        listing={listing}
        onClose={() => setInstallOpen(false)}
        open={installOpen}
      />
    </article>
  )
}

export function useListingKnowledge() {
  const { t } = useTranslation('agentStore')
  return (listing: AgentListingSummary) => {
    const parts = listingCountParts(listing.counts)
    return parts.length === 0
      ? t('card.instructionsOnly')
      : parts.map((part) => {
        if (part.kind === 'procedures') return t('card.procedures', { count: part.count })
        if (part.kind === 'examples') return t('card.examples', { count: part.count })
        if (part.kind === 'lessons') return t('card.lessons', { count: part.count })
        return t('card.documents', { count: part.count })
      }).join(' · ')
  }
}
