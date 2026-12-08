import { useId, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useDefaultTimeZone, useSetDefaultTimeZone } from '../../../facades/person-settings/time-zone'
import { useSessionTeam } from '../../../facades/projects/hooks'
import { supportedTimeZones, timeZoneLabel } from '../../../lib/time-zones'
import { Select } from '../../shared/FormControls'
import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'

const NONE = ''

/** One level's default zone: a select that saves when it is chosen, `NONE` clearing it. */
const DefaultZone = ({ emptyLabel, label, scope, teamId }: {
  emptyLabel: string
  label: string
  scope: 'organization' | 'team'
  teamId: string | null
}) => {
  const { t } = useTranslation('settings')
  const id = useId()
  const current = useDefaultTimeZone(scope, teamId)
  const save = useSetDefaultTimeZone()
  const zones = useMemo(() => supportedTimeZones(current.timeZone), [current.timeZone])
  return (
    <SettingsRow layout="stacked" title={label}>
      <div className="grid gap-2">
        <Select
          aria-label={label}
          className="time-zone-select min-w-0"
          disabled={!current.isLoaded || save.isPending}
          id={id}
          onChange={(event) => save.mutate({ scope, teamId, timeZone: event.target.value || null })}
          value={current.timeZone ?? NONE}
        >
          <option value={NONE}>{emptyLabel}</option>
          {zones.map((zone) => <option key={zone} value={zone}>{timeZoneLabel(zone)}</option>)}
        </Select>
        {save.isError ? (
          <p className="text-sm text-[color:var(--danger-text)]" role="alert">{t('organization.timeZone.saveFailed')}</p>
        ) : null}
      </div>
    </SettingsRow>
  )
}

/**
 * The zone kept for people who have not set their own and for agent work
 * nobody started, such as a schedule (docs/standards/person-settings.md →
 * "Time zone"): the organisation's and the working team's, on one page. A
 * person's own zone always wins over both.
 */
export const TimeZoneDefaults = () => {
  const { t } = useTranslation('settings')
  const team = useSessionTeam()
  return (
    <SettingsGroup description={t('organization.timeZone.description')} title={t('organization.timeZone.title')}>
      <DefaultZone emptyLabel={t('organization.timeZone.none')} label={t('organization.timeZone.organisation')}
        scope="organization" teamId={null} />
      {team ? (
        <DefaultZone emptyLabel={t('organization.timeZone.sameAsOrganisation')}
          label={t('organization.timeZone.team', { team: team.name })} scope="team" teamId={team.id} />
      ) : null}
    </SettingsGroup>
  )
}
