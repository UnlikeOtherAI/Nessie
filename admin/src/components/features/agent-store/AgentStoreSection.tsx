import { useSeenInViewport } from '../../../hooks/useSeenInViewport'
import type { AgentStorePublication } from '@nessie/schemas'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useLoadLearnedMemories } from '../../../facades/agent-store/hooks'
import { useAgentStorePublication } from '../../../facades/agent-store/publish-hooks'
import { Section } from '../../shared/PageBody'
import { agentStoreErrorMessage } from './agent-store-errors'
import { agentListingHref, agentPublishHref } from './agent-store-view'

const LINK = 'font-medium text-[color:var(--lnk)] underline'

type Origin = NonNullable<AgentStorePublication['origin']>

/** Where an added agent came from, and what is still to set up — each a doorway. */
const OriginBlock = ({ agentId, origin }: { agentId: string; origin: Origin }) => {
  const { t } = useTranslation('agentStore')
  const loadRest = useLoadLearnedMemories(agentId)
  const [error, setError] = useState<string | null>(null)
  const { pending } = origin
  const partial = origin.learned.filed < origin.learned.total

  return (
    <div className="grid gap-2 text-sm" data-testid="agent-store-origin">
      <p className="text-[color:var(--tx)]">
        {origin.listing ? (
          <Link className={LINK} to={agentListingHref(origin.listing.slug)}>{origin.listing.name}</Link>
        ) : (
          <span className="text-[color:var(--tx3)]">{t('origin.listingGone')}</span>
        )}
        <span className="text-[color:var(--tx3)]"> · {t('origin.version', { number: origin.version })}</span>
      </p>
      {origin.newerVersion !== null && origin.listing ? (
        <p className="text-[color:var(--tx2)]" data-testid="agent-store-origin-newer">
          {t('origin.newer', { number: origin.newerVersion })}{' · '}
          <Link className={LINK} to={`${agentListingHref(origin.listing.slug)}?tab=versions`}>
            {t('origin.seeChanges')}
          </Link>
        </p>
      ) : null}
      {pending.apps.length > 0 || pending.grants.length > 0 || pending.pausedSchedules > 0 ? (
        <ul className="grid gap-1 text-[color:var(--tx2)]" data-testid="agent-store-origin-pending">
          {pending.apps.map((app) => (
            <li key={app.catalogueKey}>
              {app.appSlug ? (
                <Link className={LINK} to={`/admin/apps/${app.appSlug}`}>
                  {t('origin.connectApp', { name: app.name })}
                </Link>
              ) : t('origin.connectApp', { name: app.name })}
            </li>
          ))}
          {pending.grants.map((grant) => (
            <li key={grant}>
              <Link className={LINK} to={`/admin/agents/${agentId}?tab=access`}>
                {t('origin.needsGrant', { name: t(`grant.${grant}`) })}
              </Link>
            </li>
          ))}
          {pending.pausedSchedules > 0 ? (
            <li>
              <Link className={LINK} to={`/admin/agents/${agentId}?tab=schedule`}>
                {t('origin.pausedSchedules', { count: pending.pausedSchedules })}
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
      {partial ? (
        <p
          className="flex flex-wrap items-center gap-2 text-[color:var(--tx2)]"
          data-testid="agent-store-origin-learned"
        >
          {t('origin.learnedPartial', { filed: origin.learned.filed, total: origin.learned.total })}
          {origin.canLoadLearned ? <button
            className="admin-button admin-button-compact admin-button-secondary"
            data-testid="agent-store-load-rest"
            disabled={loadRest.isPending}
            onClick={() => {
              setError(null)
              loadRest.mutate(undefined, {
                onError: (cause) => setError(agentStoreErrorMessage(cause, t, t('origin.loadRestError'))),
              })
            }}
            type="button"
          >
            {loadRest.isPending ? t('origin.loadingRest') : t('origin.loadRest')}
          </button> : null}
        </p>
      ) : null}
      {error ? <p className="text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}

/**
 * An agent's relation to the Agent Store, on its About tab: where it came
 * from when somebody added it, and where it stands when it has been
 * published. It says nothing at all for an agent that is neither — a section
 * with nothing in it is a section nobody can act on.
 */
export const AgentStoreSection = ({ agentId }: { agentId: string }) => {
  const { t } = useTranslation('agentStore')
  const [ref, seen] = useSeenInViewport<HTMLDivElement>()
  const publication = useAgentStorePublication(agentId, seen)
  const { data } = publication
  if (!data || publication.isPlaceholderData) return <div aria-hidden data-testid="agent-store-read-boundary" ref={ref} className="h-px" />
  const { listing, openVersion, origin } = data
  const published = listing !== null && listing.status === 'listed'
  if (!origin && !published && !openVersion) {
    return <div aria-hidden data-testid="agent-store-read-boundary" ref={ref} className="h-px" />
  }

  return (
    <div data-testid="agent-store-read-boundary" ref={ref}><Section title={t('origin.title')}>
      <div className="grid gap-3" data-testid="agent-store-section">
        {origin ? <OriginBlock agentId={agentId} origin={origin} /> : null}
        {published && listing ? (
          <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-store-listed-line">
            <Link className={LINK} to={`${agentListingHref(listing.slug)}?tab=manage`}>
              {t('doorway.listedLine')}
            </Link>
            {listing.version !== null ? (
              <span className="text-[color:var(--tx3)]"> · {t('origin.version', { number: listing.version })}</span>
            ) : null}
          </p>
        ) : null}
        {openVersion && data.publishable ? (
          <p className="text-sm text-[color:var(--tx2)]" data-testid="agent-store-draft-line">
            <Link className={LINK} to={agentPublishHref(agentId)}>{t('doorway.draftLine')}</Link>
          </p>
        ) : null}
      </div>
    </Section></div>
  )
}
