import { Skeleton } from '../../primitives/Skeleton'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HubSpotSyncField, HubSpotSyncGroup, HubSpotSyncConfig } from '@nessie/schemas'

import { FormError } from '../../shared/FormActions'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import {
  syncErrorCode,
  useHubSpotSyncCommand,
  useHubSpotSyncSchema,
} from '../../../facades/hubspot-sync/hooks'

const CODECS: HubSpotSyncField['codec'][] = [
  'text',
  'name',
  'location',
  'list',
  'number',
  'boolean',
  'date',
  'datetime',
  'currency',
  'option',
  'json',
]
const codecFor = (type: string): HubSpotSyncField['codec'] =>
  (
    ({
      personal_name: 'name',
      location: 'location',
      email: 'list',
      phone: 'list',
      domain: 'list',
      select: 'option',
      status: 'option',
      currency: 'currency',
      number: 'number',
      boolean: 'boolean',
      date: 'date',
      datetime: 'datetime',
      json: 'json',
    }) as Record<string, HubSpotSyncField['codec']>
  )[type] ?? 'text'

type Props = {
  viewer: string
  team: string
  group: HubSpotSyncGroup
  config: NonNullable<HubSpotSyncConfig['groups'][HubSpotSyncGroup]>
  enabled: boolean
  disabled: boolean
  onChange: (fields: HubSpotSyncField[]) => void
}
export const SyncFieldMapping = ({ viewer, team, group, config, enabled, disabled, onChange }: Props) => {
  const { t } = useTranslation('hubspotSync')
  const schema = useHubSpotSyncSchema(viewer, team, group, enabled)
  const command = useHubSpotSyncCommand(viewer, team)
  const [error, setError] = useState<string | null>(null)
  const [newDeep, setNewDeep] = useState('')
  const [newHub, setNewHub] = useState('')
  const data = schema.data?.groups[0]
  const deepFields =
    data?.deepcrm.filter(
      (field) =>
        !['actor_reference', 'record_reference', 'timestamp_system'].includes(field.type) &&
        !['hubspot_sync_id', 'external_ref', 'kind'].includes(field.key),
    ) ?? []
  const hubFields = data?.hubspot.filter((field) => field.key !== 'nessie_deepcrm_id') ?? []
  const patch = (index: number, values: Partial<HubSpotSyncField>) =>
    onChange(config.fields.map((field, position) => (position === index ? { ...field, ...values } : field)))
  const prepare = async () => {
    setError(null)
    try {
      await command.mutateAsync({ kind: 'prepare', body: { group, direction: config.direction } })
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  if (schema.isLoading) return <Skeleton label={t('mapping.loading')} variant="list" />
  return (
    <div className="grid gap-4 pt-3">
      {data?.errorCode || schema.isError ? (
        <FormError>{t(syncFailureKey(data?.errorCode ?? syncErrorCode(schema.error)))}</FormError>
      ) : null}
      <p className="text-sm text-[color:var(--tx2)]">{t('mapping.description')}</p>
      {config.fields.map((field, index) => {
        const options = hubFields.find((attr) => attr.key === field.hubspot[0])?.options ?? []
        const destinationOptions = deepFields.find((attr) => attr.key === field.deepcrm)?.options ?? []
        return (
          <div className="grid gap-3 border-t border-[color:var(--sep)] pt-3" key={index}>
            <div className="grid items-start gap-3 lg:grid-cols-4">
              <FormField label={t('mapping.deepcrm')}>
                <Select
                  disabled={disabled}
                  onChange={(event) =>
                    patch(index, {
                      deepcrm: event.target.value,
                      codec: codecFor(
                        deepFields.find((attr) => attr.key === event.target.value)?.type ?? 'text',
                      ),
                    })
                  }
                  value={field.deepcrm}
                >
                  {!deepFields.some((attr) => attr.key === field.deepcrm) ? (
                    <option value={field.deepcrm}>
                      {field.deepcrm} — {t('mapping.unavailable')}
                    </option>
                  ) : null}
                  {deepFields.map((attr) => (
                    <option key={attr.key} value={attr.key}>
                      {attr.label}
                    </option>
                  ))}
                </Select>
              </FormField>
              <div className="grid gap-2">
                {field.hubspot.map((key, position) => (
                  <FormField
                    key={position}
                    label={
                      field.codec === 'location'
                        ? t(
                            `locationParts.${['line1', 'line2', 'city', 'region', 'country', 'postal', 'lat', 'lng'][position]}`,
                          )
                        : t('mapping.hubspot', { number: position + 1 })
                    }
                  >
                    <Select
                      disabled={disabled}
                      onChange={(event) =>
                        patch(index, {
                          hubspot: field.hubspot.map((entry, at) =>
                            at === position ? event.target.value : entry,
                          ),
                        })
                      }
                      value={key}
                    >
                      {!hubFields.some((attr) => attr.key === key) ? (
                        <option value={key}>
                          {key} — {t('mapping.unavailable')}
                        </option>
                      ) : null}
                      {hubFields.map((attr) => (
                        <option key={attr.key} value={attr.key}>
                          {attr.label}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ))}
                {!disabled && field.hubspot.length < 8 ? (
                  <button
                    className="admin-button admin-button-secondary"
                    onClick={() =>
                      patch(index, {
                        hubspot: [
                          ...field.hubspot,
                          hubFields.find((attr) => !field.hubspot.includes(attr.key))?.key ??
                            field.hubspot[0]!,
                        ],
                      })
                    }
                    type="button"
                  >
                    {t('mapping.addProperty')}
                  </button>
                ) : null}
                {!disabled && field.hubspot.length > 1 ? (
                  <button
                    className="admin-button admin-button-secondary"
                    onClick={() => patch(index, { hubspot: field.hubspot.slice(0, -1) })}
                    type="button"
                  >
                    {t('mapping.removeProperty')}
                  </button>
                ) : null}
              </div>
              <FormField label={t('mapping.conversion')}>
                <Select
                  disabled={disabled}
                  onChange={(event) =>
                    patch(index, { codec: event.target.value as HubSpotSyncField['codec'] })
                  }
                  value={field.codec}
                >
                  {CODECS.map((codec) => (
                    <option key={codec} value={codec}>
                      {t(`codecs.${codec}`)}
                    </option>
                  ))}
                </Select>
              </FormField>
              <div className="grid gap-2">
                {field.codec === 'currency' ? (
                  <FormField label={t('mapping.currency')}>
                    <Input
                      disabled={disabled}
                      maxLength={3}
                      onChange={(event) => patch(index, { currency: event.target.value.toUpperCase() })}
                      placeholder="USD"
                      value={field.currency ?? ''}
                    />
                  </FormField>
                ) : null}
                {!disabled ? (
                  <button
                    className="admin-button admin-button-secondary"
                    onClick={() => onChange(config.fields.filter((_entry, position) => position !== index))}
                    type="button"
                  >
                    {t('mapping.remove')}
                  </button>
                ) : null}
              </div>
            </div>
            {field.codec === 'option' ? (
              <div className="grid gap-2">
                <p className="text-sm text-[color:var(--tx2)]">{t('mapping.options')}</p>
                {options.map((option) => (
                  <FormField key={option.id} label={option.label}>
                    <Select
                      disabled={disabled}
                      onChange={(event) =>
                        patch(index, {
                          options: [
                            ...field.options.filter((entry) => entry.hubspot !== option.id),
                            ...(event.target.value
                              ? [{ hubspot: option.id, deepcrm: event.target.value }]
                              : []),
                          ],
                        })
                      }
                      value={field.options.find((entry) => entry.hubspot === option.id)?.deepcrm ?? ''}
                    >
                      <option value="">{t('mapping.notMapped')}</option>
                      {destinationOptions.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.label}
                        </option>
                      ))}
                    </Select>
                  </FormField>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
      {!disabled && data && !data.errorCode ? (
        <div className="grid items-end gap-3 md:grid-cols-3">
          <FormField label={t('mapping.addDeepcrm')}>
            <Select onChange={(event) => setNewDeep(event.target.value)} value={newDeep}>
              <option value="">{t('mapping.choose')}</option>
              {deepFields
                .filter((attr) => !config.fields.some((field) => field.deepcrm === attr.key))
                .map((attr) => (
                  <option key={attr.key} value={attr.key}>
                    {attr.label}
                  </option>
                ))}
            </Select>
          </FormField>
          <FormField label={t('mapping.addHubspot')}>
            <Select onChange={(event) => setNewHub(event.target.value)} value={newHub}>
              <option value="">{t('mapping.choose')}</option>
              {hubFields
                .filter((attr) => !config.fields.some((field) => field.hubspot.includes(attr.key)))
                .map((attr) => (
                  <option key={attr.key} value={attr.key}>
                    {attr.label}
                  </option>
                ))}
            </Select>
          </FormField>
          <button
            className="admin-button admin-button-secondary"
            disabled={!newDeep || !newHub || config.fields.length >= 50}
            onClick={() => {
              onChange([
                ...config.fields,
                {
                  deepcrm: newDeep,
                  hubspot: [newHub],
                  codec: codecFor(deepFields.find((attr) => attr.key === newDeep)?.type ?? 'text'),
                  options: [],
                },
              ])
              setNewDeep('')
              setNewHub('')
            }}
            type="button"
          >
            {t('mapping.add')}
          </button>
        </div>
      ) : null}
      {!disabled ? (
        <div className="grid justify-items-start gap-2">
          <p className="text-sm text-[color:var(--tx2)]">{t('mapping.prepareHint')}</p>
          <button
            className="admin-button admin-button-secondary"
            disabled={command.isPending || config.direction === 'off'}
            onClick={() => void prepare()}
            type="button"
          >
            {t('mapping.prepare')}
          </button>
          {error ? <FormError>{t(syncFailureKey(error))}</FormError> : null}
        </div>
      ) : null}
    </div>
  )
}
