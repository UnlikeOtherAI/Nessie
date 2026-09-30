import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  HUBSPOT_SYNC_GROUPS,
  HubSpotSyncConfigSchema,
  type HubSpotSyncConfig,
  type HubSpotSyncGroup,
} from '@nessie/schemas'

import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { FormActions, FormError, FormSuccess } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import { syncErrorCode, useHubSpotSyncCommand } from '../../../facades/hubspot-sync/hooks'
import { SyncConnection, type SyncTeam } from './SyncConnection'
import { SyncFieldMapping } from './SyncFieldMapping'
import { SyncRun } from './SyncRun'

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
  const [saved, setSaved] = useState(false)
  const command = useHubSpotSyncCommand(viewer, team.id)
  const active = team.run && !['completed', 'stopped', 'failed'].includes(team.run.state)
  const disabled = !team.canConfigure || command.isPending || Boolean(active)
  const parsed = HubSpotSyncConfigSchema.safeParse(config)
  const dirty = !parsed.success || JSON.stringify(parsed.data) !== JSON.stringify(team.connection.config)
  const usable = team.deepCrmAvailable && team.linkedToUoa
  const patch = (
    group: HubSpotSyncGroup,
    value: Partial<NonNullable<HubSpotSyncConfig['groups'][HubSpotSyncGroup]>>,
  ) => {
    setConfig((current) => ({
      groups: { ...current.groups, [group]: { ...current.groups[group]!, ...value } },
    }))
    setSaved(false)
  }
  const perform = async (preview: boolean) => {
    setError(null)
    setSaved(false)
    try {
      await command.mutateAsync(preview ? { kind: 'preview' } : { kind: 'config', body: config })
      if (!preview) {
        setConfig(HubSpotSyncConfigSchema.parse(config))
        setSaved(true)
      }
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
                onChange={(direction) => patch(group, { direction })}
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
                    onChange={(fields) => patch(group, { fields })}
                    team={team.id}
                    viewer={viewer}
                  />
                ) : null}
              </details>
            ) : null}
          </div>
        ))}
        {team.canConfigure ? (
          <FormActions>
            {dirty ? (
              <button
                className="admin-button admin-button-secondary"
                disabled={command.isPending || Boolean(active)}
                onClick={() => {
                  setConfig(team.connection.config)
                  setSaved(false)
                }}
                type="button"
              >
                {t('cancel')}
              </button>
            ) : null}
            <button
              className="admin-button admin-button-secondary"
              disabled={disabled || !dirty || !usable}
              onClick={() => void perform(false)}
              type="button"
            >
              {t('directions.save')}
            </button>
            <button
              className="admin-button"
              disabled={
                disabled ||
                dirty ||
                !usable ||
                HUBSPOT_SYNC_GROUPS.every((group) => config.groups[group]!.direction === 'off')
              }
              onClick={() => void perform(true)}
              type="button"
            >
              {t('run.preview')}
            </button>
          </FormActions>
        ) : null}
        {error ? <FormError>{t(syncFailureKey(error))}</FormError> : null}
        {saved ? <FormSuccess>{t('directions.saved')}</FormSuccess> : null}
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
