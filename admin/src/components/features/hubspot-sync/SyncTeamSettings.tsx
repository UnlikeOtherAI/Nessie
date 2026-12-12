import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  HUBSPOT_SYNC_GROUPS,
  HubSpotSyncConfigSchema,
  type HubSpotSyncConfig,
  type HubSpotSyncGroup,
} from '@nessie/schemas'

import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { FormActions, FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { SaveStatus } from '../../shared/SaveStatus'
import { useAutosave } from '../../../hooks/useAutosave'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import { syncErrorCode, useHubSpotSyncCommand } from '../../../facades/hubspot-sync/hooks'
import { SyncConnection, type SyncTeam } from './SyncConnection'
import { SyncFieldMapping } from './SyncFieldMapping'
import { SyncRun } from './SyncRun'

/**
 * Which way each kind of customer data goes, and its field mappings. They save
 * as they change (docs/standards/design-system.md → "Settings save as they
 * change"): a direction at once, a mapping once it has rested — the whole
 * configuration each time, as the route takes it, and only when it is a whole
 * configuration. Preview reads what is saved, so it waits for the last change.
 */
const SyncDirections = ({
  team,
  viewer,
}: {
  team: SyncTeam & { connection: NonNullable<SyncTeam['connection']> }
  viewer: string
}) => {
  const { t } = useTranslation('hubspotSync')
  const [config, setConfig] = useState(team.connection.config)
  const [expanded, setExpanded] = useState<Partial<Record<HubSpotSyncGroup, boolean>>>({})
  const [error, setError] = useState<string | null>(null)
  const command = useHubSpotSyncCommand(viewer, team.id)
  const active = team.run && !['completed', 'stopped', 'failed'].includes(team.run.state)
  const disabled = !team.canConfigure || Boolean(active)
  const parsed = HubSpotSyncConfigSchema.safeParse(config)
  const dirty = !parsed.success || JSON.stringify(parsed.data) !== JSON.stringify(team.connection.config)
  const usable = team.deepCrmAvailable && team.linkedToUoa
  const autosave = useAutosave<{ config: HubSpotSyncConfig }>(
    (next) => command.mutateAsync({ kind: 'config', body: next.config }),
    (_next, cause) => {
      setError(syncErrorCode(cause))
      // Refused: the directions go back to what the team has saved.
      setConfig(team.connection.config)
    },
  )
  const { flush, saveAfterRest } = autosave
  const patch = (
    group: HubSpotSyncGroup,
    value: Partial<NonNullable<HubSpotSyncConfig['groups'][HubSpotSyncGroup]>>,
    now: boolean,
  ) => {
    const next = { groups: { ...config.groups, [group]: { ...config.groups[group]!, ...value } } }
    setConfig(next)
    setError(null)
    const whole = HubSpotSyncConfigSchema.safeParse(next)
    if (!whole.success || !usable) return
    saveAfterRest({ config: whole.data })
    if (now) flush()
  }
  const preview = async () => {
    setError(null)
    try {
      await command.mutateAsync({ kind: 'preview' })
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  return (
    <>
      <Section
        className="min-w-0 grid-cols-1"
        title={t('directions.title')}
        description={t('directions.description')}
      >
        {HUBSPOT_SYNC_GROUPS.map((group) => (
          <div className="grid min-w-0 gap-3 border-b border-[color:var(--sep)] pb-4" key={group}>
            <div className="grid min-w-0 gap-2 lg:grid-cols-[12rem_minmax(0,1fr)] lg:items-center">
              <h3 className="text-sm font-medium">{t(`groups.${group}`)}</h3>
              <ChoiceGroup
                className="min-w-0"
                label={t('directions.label', { group: t(`groups.${group}`) })}
                labelHidden
                onChange={(direction) => patch(group, { direction }, true)}
                options={(['off', 'to_hubspot', 'from_hubspot', 'both'] as const).map((value) => ({
                  value,
                  label: t(`directions.${value}`),
                  disabled,
                }))}
                value={config.groups[group]!.direction}
              />
            </div>
            {team.canConfigure ? (
              <details
                onToggle={(event) => {
                  const open = event.currentTarget.open
                  setExpanded((current) => ({ ...current, [group]: open }))
                }}
              >
                <summary className="cursor-pointer text-sm text-[color:var(--tx2)]">
                  {t('mapping.title', { count: config.groups[group]!.fields.length })}
                </summary>
                {expanded[group] ? (
                  <SyncFieldMapping
                    config={config.groups[group]!}
                    disabled={disabled}
                    enabled={usable}
                    group={group}
                    onChange={(fields) => patch(group, { fields }, false)}
                    team={team.id}
                    viewer={viewer}
                  />
                ) : null}
              </details>
            ) : null}
          </div>
        ))}
        {team.canConfigure ? (
          <SaveStatus
            error={autosave.state === 'failed' && error ? t(syncFailureKey(error)) : null}
            onRetry={autosave.retry}
            state={autosave.state}
          />
        ) : null}
        {team.canConfigure ? (
          <FormActions>
            <button
              className="admin-button"
              disabled={
                disabled ||
                command.isPending ||
                dirty ||
                !usable ||
                HUBSPOT_SYNC_GROUPS.every((group) => config.groups[group]!.direction === 'off')
              }
              onClick={() => void preview()}
              type="button"
            >
              {t('run.preview')}
            </button>
          </FormActions>
        ) : null}
        {error && autosave.state !== 'failed' ? <FormError>{t(syncFailureKey(error))}</FormError> : null}
      </Section>
      {team.run ? (
        <SyncRun
          canConfigure={team.canConfigure}
          config={team.connection.config}
          key={team.run.id}
          run={team.run}
          team={team.id}
          viewer={viewer}
        />
      ) : null}
    </>
  )
}
export const SyncTeamSettings = ({ team, viewer }: { team: SyncTeam; viewer: string }) => {
  const { t } = useTranslation('hubspotSync')
  return (
    <div className="grid min-w-0 gap-6">
      {!team.deepCrmAvailable ? <FormError>{t(syncFailureKey('DEEPCRM_NOT_CONFIGURED'))}</FormError> : null}
      {!team.linkedToUoa ? <FormError>{t(syncFailureKey('UOA_TEAM_REQUIRED'))}</FormError> : null}
      <SyncConnection team={team} viewer={viewer} />
      {team.connection?.connected ? (
        <SyncDirections
          key={team.connection.portalId}
          team={{ ...team, connection: team.connection }}
          viewer={viewer}
        />
      ) : null}
    </div>
  )
}
