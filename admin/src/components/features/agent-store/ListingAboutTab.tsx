import type { AgentListingAppNeed, AgentListingDetail } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Icon } from '../../primitives/icons'
import { tierName } from '../model-tiers/tier-copy'
import { comesWithRows, type ComesWithRow, type ListingGroup } from './listing-view'

type ListingAboutTabProps = {
  listing: AgentListingDetail
  onOpenGroup: (group: ListingGroup) => void
}

const SECTION = 'border-t border-[color:var(--sep)] pt-5 first:border-t-0 first:pt-0'
const HEADING = 'mb-3 text-sm font-semibold text-[color:var(--tx)]'

const APP_TONE: Record<AgentListingAppNeed['state'], string> = {
  connectable: 'text-[color:var(--tx3)]',
  connected: 'text-[color:var(--success-text)]',
  unavailable: 'text-[color:var(--tx3)]',
}

/**
 * What an installer decides on: what it comes with, what it will ask for in
 * this team, and the model it was published on. Each "comes with" row is a
 * door into What's inside — a count nobody can open is decoration.
 */
export const ListingAboutTab = ({ listing, onOpenGroup }: ListingAboutTabProps) => {
  const { t } = useTranslation('agentStore')
  const { t: tiersT } = useTranslation('modelTiers')
  const rowLabel: Record<ComesWithRow['kind'], string> = {
    checklists: t('listing.comesChecklists'),
    documents: t('listing.comesDocuments'),
    examples: t('listing.comesExamples'),
    instructions: t('listing.comesInstructions'),
    lessons: t('listing.comesLessons'),
    procedures: t('listing.comesProcedures'),
    schedules: t('listing.comesSchedules'),
  }
  const appState: Record<AgentListingAppNeed['state'], string> = {
    connectable: t('listing.appConnectable'),
    connected: t('listing.appConnected'),
    unavailable: t('listing.appUnavailable'),
  }
  const nothingAsked = listing.needs.apps.length === 0 && listing.needs.grants.length === 0
  const hint = listing.modelHint

  return (
    <div className="grid gap-5" data-testid="listing-about">
      <section className={SECTION} data-testid="listing-comes-with">
        <h3 className={HEADING}>{t('listing.comesWith')}</h3>
        <ul className="divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]">
          {comesWithRows(listing.counts).map((row) => (
            <li key={row.kind}>
              <button
                className={[
                  'flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm',
                  'transition-colors hover:bg-[color:var(--overlay-weak)] pointer-coarse:min-h-11',
                ].join(' ')}
                data-testid={`listing-comes-${row.kind}`}
                onClick={() => onOpenGroup(row.group)}
                type="button"
              >
                <span className="min-w-0 flex-1 text-[color:var(--tx)]">
                  {rowLabel[row.kind]}
                  {row.count !== null ? (
                    <span className="text-[color:var(--tx3)]"> · {row.count}</span>
                  ) : null}
                  {row.kind === 'instructions' ? (
                    <span className="text-[color:var(--tx3)]"> — {t('listing.comesInstructionsHelp')}</span>
                  ) : null}
                  {row.kind === 'schedules' ? (
                    <span className="text-[color:var(--tx3)]"> — {t('listing.comesSchedulesHelp')}</span>
                  ) : null}
                </span>
                <span className="shrink-0 text-[color:var(--tx3)]"><Icon name="chevronRight" size="xs" /></span>
              </button>
            </li>
          ))}
        </ul>
        {listing.worksWithTeam ? (
          <p className="mt-3 text-xs leading-5 text-[color:var(--tx3)]" data-testid="listing-works-with-team">
            {t('listing.worksWithTeam')}
          </p>
        ) : null}
      </section>

      <section className={SECTION} data-testid="listing-asks-for">
        <h3 className={HEADING}>{t('listing.asksFor')}</h3>
        {nothingAsked ? (
          <p className="text-sm text-[color:var(--tx3)]">{t('listing.asksNothing')}</p>
        ) : (
          <div className="grid gap-3">
            {listing.needs.apps.length > 0 ? (
              <ul className="grid gap-2">
                {listing.needs.apps.map((app) => (
                  <li
                    className="flex flex-wrap items-baseline gap-x-2 text-sm"
                    data-app-state={app.state}
                    data-testid={`listing-app-${app.catalogueKey}`}
                    key={app.catalogueKey}
                  >
                    {app.appSlug ? (
                      <Link className="font-medium text-[color:var(--lnk)] underline" to={`/admin/apps/${app.appSlug}`}>
                        {app.name}
                      </Link>
                    ) : (
                      <span className="font-medium text-[color:var(--tx)]">{app.name}</span>
                    )}
                    <span className={`text-xs ${APP_TONE[app.state]}`}>{appState[app.state]}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {listing.needs.grants.length > 0 ? (
              <div>
                <ul className="grid gap-1 text-sm text-[color:var(--tx)]">
                  {listing.needs.grants.map((grant) => (
                    <li data-testid={`listing-grant-${grant}`} key={grant}>{t(`grant.${grant}`)}</li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-[color:var(--tx3)]">{t('listing.grantsHelp')}</p>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {hint ? (
        <section className={SECTION} data-testid="listing-model">
          <h3 className={HEADING}>{t('listing.model')}</h3>
          <p className="text-sm text-[color:var(--tx2)]">
            {hint.tierLevel !== null
              ? t('listing.modelHintTier', {
                model: hint.displayName,
                tier: tierName({ label: null, level: hint.tierLevel }, tiersT),
              })
              : t('listing.modelHint', { model: hint.displayName })}
          </p>
        </section>
      ) : null}
    </div>
  )
}
