import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HubSpotSyncConfig, HubSpotSyncItem, HubSpotSyncRecord, HubSpotSyncSide } from '@nessie/schemas'

import { ChoiceGroup } from '../../shared/ChoiceGroup'
import { FormActions, FormError } from '../../shared/FormActions'
import { Input, Select } from '../../shared/FormControls'
import { FormField } from '../../shared/FormField'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import {
  syncErrorCode,
  useHubSpotSyncCandidates,
  useHubSpotSyncCommand,
  useHubSpotSyncSchema,
} from '../../../facades/hubspot-sync/hooks'

const display = (value: unknown): string =>
  value === null || value === undefined
    ? '—'
    : typeof value === 'string'
      ? value
      : JSON.stringify(value, null, 2)
type Props = { viewer: string; team: string; runId: string; item: HubSpotSyncItem; config: HubSpotSyncConfig }
export const SyncReview = ({ viewer, team, runId, item, config }: Props) => {
  const { t } = useTranslation('hubspotSync')
  const command = useHubSpotSyncCommand(viewer, team)
  const search = useHubSpotSyncCandidates(team, runId, item.id)
  const schema = useHubSpotSyncSchema(viewer, team, item.group, true)
  const fieldLabel = (key: string) =>
    schema.data?.groups[0]?.deepcrm.find((field) => field.key === key)?.label ?? key
  const [selected, setSelected] = useState<HubSpotSyncRecord | null>(null)
  const [choices, setChoices] = useState<Record<string, HubSpotSyncSide>>({})
  const [query, setQuery] = useState('')
  const [searchMode, setSearchMode] = useState<'query' | 'recordId'>('query')
  const [error, setError] = useState<string | null>(null)
  const target = selected ?? item.target
  const candidates = search.data?.records ?? item.candidates
  const source = item.source
  const fields = config.groups[item.group]?.fields ?? []
  const choose = async (action: 'link' | 'create' | 'skip' | 'refresh') => {
    setError(null)
    try {
      await command.mutateAsync({
        kind: 'decision',
        runId,
        itemId: item.id,
        body:
          action === 'refresh'
            ? { action }
            : {
                action,
                fields: choices,
                ...(source ? { sourceStamp: source.stamp } : {}),
                ...(action === 'link' && target ? { targetId: target.id, targetStamp: target.stamp } : {}),
              },
      })
      setSelected(null)
      setChoices({})
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  const records: Partial<Record<HubSpotSyncSide, HubSpotSyncRecord>> = {
    [item.sourceSide]: source ?? undefined,
    [item.sourceSide === 'hubspot' ? 'deepcrm' : 'hubspot']: target ?? undefined,
  }
  const metadata =
    records.hubspot?.values.hubspot_email_metadata ?? records.deepcrm?.values.hubspot_email_metadata
  const attachments =
    metadata &&
    typeof metadata === 'object' &&
    'attachmentIds' in metadata &&
    Array.isArray(metadata.attachmentIds)
      ? metadata.attachmentIds.length
      : 0
  return (
    <article className="grid min-w-0 gap-4 rounded-lg border border-[color:var(--sep)] p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-medium">{source?.label ?? t('review.unavailable')}</h3>
        <span className="text-sm text-[color:var(--tx2)]">
          {t(`groups.${item.group}`)} · {t(`itemStates.${item.state}`)}
        </span>
      </div>
      <p className="text-sm text-[color:var(--tx2)]">
        {t(`reasons.${item.reason ?? 'name_company_review'}`, {
          defaultValue: t('reasons.name_company_review'),
        })}
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="grid gap-1">
          <span className="text-xs text-[color:var(--tx3)]">{t(`sides.${item.sourceSide}`)}</span>
          <span className="break-all text-sm">
            {source?.label ?? t('review.unavailable')}{' '}
            <span className="text-[color:var(--tx3)]">#{source?.id ?? '—'}</span>
          </span>
          {source?.companies?.length ? (
            <span className="text-sm text-[color:var(--tx2)]">{source.companies.join(' · ')}</span>
          ) : null}
        </div>
        <div className="grid gap-1">
          <span className="text-xs text-[color:var(--tx3)]">
            {t(`sides.${item.sourceSide === 'hubspot' ? 'deepcrm' : 'hubspot'}`)}
          </span>
          <span className="break-all text-sm">
            {target?.label ?? t('review.noCounterpart')}{' '}
            {target ? <span className="text-[color:var(--tx3)]">#{target.id}</span> : null}
          </span>
          {target?.companies?.length ? (
            <span className="text-sm text-[color:var(--tx2)]">{target.companies.join(' · ')}</span>
          ) : null}
        </div>
      </div>
      {candidates.length ? (
        <div className="grid gap-2">
          <p className="text-sm font-medium">{t('review.possibleMatches')}</p>
          {candidates.map((candidate) => (
            <button
              className="admin-button admin-button-secondary justify-start text-left"
              key={candidate.id}
              onClick={() => setSelected(candidate)}
              type="button"
            >
              <span className="min-w-0 break-all">
                {candidate.label} · #{candidate.id}
                {candidate.companies?.length ? (
                  <span className="block text-sm text-[color:var(--tx2)]">
                    {candidate.companies.join(' · ')}
                  </span>
                ) : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="grid items-end gap-2 md:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault()
          void search
            .mutateAsync(searchMode === 'query' ? { query } : { recordId: query })
            .catch((cause: unknown) => setError(syncErrorCode(cause)))
        }}
      >
        <FormField label={t('review.findAnother')}>
          <Select
            onChange={(event) => setSearchMode(event.target.value as 'query' | 'recordId')}
            value={searchMode}
          >
            <option value="query">{t('review.byName')}</option>
            <option value="recordId">{t('review.byId')}</option>
          </Select>
        </FormField>
        <FormField label={t(searchMode === 'query' ? 'review.searchName' : 'review.recordId')}>
          <Input onChange={(event) => setQuery(event.target.value)} value={query} />
        </FormField>
        <button
          className="admin-button admin-button-secondary"
          disabled={!query.trim() || search.isPending}
          type="submit"
        >
          {t('review.search')}
        </button>
      </form>
      {search.data?.incomplete ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('review.searchIncomplete')}</p>
      ) : null}
      <details className="min-w-0">
        <summary className="cursor-pointer text-sm font-medium">{t('review.compareFields')}</summary>
        <div className="mt-3 grid min-w-0 gap-3">
          {fields.map((field) => (
            <div className="grid min-w-0 gap-2 border-t border-[color:var(--sep)] pt-2" key={field.deepcrm}>
              <span className="text-sm font-medium">{fieldLabel(field.deepcrm)}</span>
              <div className="grid min-w-0 gap-3 md:grid-cols-2">
                <div className="min-w-0">
                  <span className="text-xs text-[color:var(--tx3)]">{t('sides.hubspot')}</span>
                  <pre className="whitespace-pre-wrap break-words text-xs">
                    {field.hubspot.map((key) => display(records.hubspot?.values[key])).join('\n')}
                  </pre>
                </div>
                <div className="min-w-0">
                  <span className="text-xs text-[color:var(--tx3)]">{t('sides.deepcrm')}</span>
                  <pre className="whitespace-pre-wrap break-words text-xs">
                    {display(records.deepcrm?.values[field.deepcrm])}
                  </pre>
                </div>
              </div>
            </div>
          ))}
        </div>
      </details>
      {item.conflictFields.length ? (
        <div className="grid gap-3">
          <p className="text-sm text-[color:var(--tx2)]">{t('review.conflicts')}</p>
          {item.conflictFields.map((field) => (
            <ChoiceGroup
              className="min-w-0"
              key={field}
              label={fieldLabel(field)}
              onChange={(side) => setChoices((current) => ({ ...current, [field]: side as HubSpotSyncSide }))}
              options={[
                { value: 'hubspot', label: t('review.useHubspot') },
                { value: 'deepcrm', label: t('review.useDeepcrm') },
              ]}
              value={choices[field] ?? ''}
            />
          ))}
        </div>
      ) : null}
      {item.group === 'emails' ? (
        <p className="text-sm text-[color:var(--tx2)]">
          {t('review.emailHistory')}
          {attachments ? ` ${t('review.attachments', { count: attachments })}` : ''}
        </p>
      ) : null}
      {item.errorCode || error ? <FormError>{t(syncFailureKey(error ?? item.errorCode))}</FormError> : null}
      <FormActions>
        <button
          className="admin-button admin-button-secondary"
          disabled={command.isPending}
          onClick={() => void choose('skip')}
          type="button"
        >
          {t('review.skip')}
        </button>
        {item.state === 'stale' || item.state === 'unknown' ? (
          <button
            className="admin-button admin-button-secondary"
            disabled={command.isPending}
            onClick={() => void choose('refresh')}
            type="button"
          >
            {t('review.refresh')}
          </button>
        ) : null}
        {item.state !== 'unknown' &&
        item.state !== 'stale' &&
        item.reason !== 'paired_records' &&
        item.reason !== 'field_conflict' ? (
          <button
            className="admin-button admin-button-secondary"
            disabled={command.isPending || !source}
            onClick={() => void choose('create')}
            type="button"
          >
            {t('review.create')}
          </button>
        ) : null}
        <button
          className="admin-button"
          disabled={
            command.isPending ||
            !source ||
            !target ||
            item.state === 'stale' ||
            item.conflictFields.some((field) => !choices[field])
          }
          onClick={() => void choose('link')}
          type="button"
        >
          {t(item.state === 'unknown' ? 'review.reconcile' : 'review.link')}
        </button>
      </FormActions>
    </article>
  )
}
