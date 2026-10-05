import type { AgentListingVersionRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Pill } from '../../primitives/Pill'
import { useStoreDates } from './agent-store-dates'

/** Every published version, newest first, with its publisher's own words on what changed. */
export const ListingVersionsTab = ({ versions }: { versions: readonly AgentListingVersionRecord[] }) => {
  const { t } = useTranslation('agentStore')
  const dates = useStoreDates()
  const ordered = [...versions].sort((left, right) => right.number - left.number)

  return (
    <ul
      className="max-w-2xl divide-y divide-[color:var(--sep)] border-y border-[color:var(--sep)]"
      data-testid="listing-versions"
    >
      {ordered.map((version) => (
        <li className="grid gap-1 px-1 py-3" data-testid={`listing-version-${version.number}`} key={version.number}>
          <div className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--tx)]">
            <span className="font-medium">
              {t('listing.versionRow', { date: dates.date(version.publishedAt), number: version.number })}
            </span>
            <Pill tone={version.current ? 'success' : 'muted'} uppercase={false}>
              {version.current ? t('listing.versionCurrent') : t('listing.versionReplaced')}
            </Pill>
          </div>
          {version.changeNote ? (
            <p className="whitespace-pre-line text-sm text-[color:var(--tx2)]">{version.changeNote}</p>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
