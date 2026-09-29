import { useTranslation } from 'react-i18next'
import type { DeepCrmToolGroupsResponse } from '@nessie/schemas'
import { useDeepCrmToolGroups } from '../../../facades/integrations/deep-crm-hooks'
import { EmptyState } from '../../shared/EmptyState'
import { ToolCategoryIcon } from '../../shared/ToolCategoryIcon'

type Translate = (key: string, options?: Record<string, string | number>) => string

/** One DeepCRM group as a line: how many tools, and how many of them wait for an owner. */
export const deepCrmGroupSummary = (
  group: NonNullable<DeepCrmToolGroupsResponse['team']>['groups'][number],
  t: Translate,
): string => [
  t('about.groupTools', { count: group.counts.tools }),
  ...(group.counts.explicit > 0 ? [t('about.groupExplicit', { count: group.counts.explicit })] : []),
].join(' · ')

/**
 * What DeepCRM lets this team's agents do, on the app page's About tab
 * (docs/plans/2026-09-28-deepcrm-agent-tools/team-enablement.md → "The app
 * page"): DeepCRM's own groups, in DeepCRM's order, each with its tool count —
 * the Access tab's rows and grouping, read with no agent. Which tools each
 * agent holds is the Agents tab's; this says what there is to hold.
 */
export const DeepCrmCapabilityGroups = () => {
  const { t } = useTranslation('deepCrm')
  const groups = useDeepCrmToolGroups()

  if (groups.isPending) {
    return <p className="text-sm text-[color:var(--tx3)]" data-testid="app-capabilities">{t('team.reading')}</p>
  }
  if (groups.isError) {
    return (
      <p className="text-sm text-[color:var(--danger-text)]" data-testid="app-capabilities" role="alert">
        {t('about.unread')}
      </p>
    )
  }
  const team = groups.data.team
  if (!team || team.groups.length === 0) {
    return (
      <div data-testid="app-capabilities">
        <EmptyState>{t('about.none')}</EmptyState>
      </div>
    )
  }

  return (
    <div className="grid gap-4" data-testid="app-capabilities">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-sm text-[color:var(--tx2)]">
          {t('readiness.toolCount', { count: team.counts.tools, groups: team.groups.length })}
        </span>
        {team.counts.explicit > 0 ? (
          <span className="text-xs text-[color:var(--tx3)]">{t('about.explicitNote')}</span>
        ) : null}
      </div>
      <ul className="grid gap-2">
        {team.groups.map((group) => (
          <li
            className={[
              'flex items-start gap-3 rounded-[var(--radius-md)]',
              'border border-[color:var(--sep)] bg-[color:var(--panel-soft)] px-4 py-3',
            ].join(' ')}
            data-deep-crm-group={group.id}
            key={group.id}
          >
            <ToolCategoryIcon source="mcp-remote" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-[color:var(--tx)]">{group.label}</div>
              <p className="mt-0.5 text-xs leading-5 text-[color:var(--tx3)]">{deepCrmGroupSummary(group, t)}</p>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
