import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { HubSpotSyncConfig, HubSpotSyncRun as SyncRunRecord } from '@nessie/schemas'

import { FormActions, FormError } from '../../shared/FormActions'
import { Section } from '../../shared/PageBody'
import { syncFailureKey } from '../../../facades/hubspot-sync/errors'
import {
  syncErrorCode,
  useHubSpotSyncCommand,
  useHubSpotSyncItems,
} from '../../../facades/hubspot-sync/hooks'
import { SyncReview } from './SyncReview'

export const SyncRun = ({
  viewer,
  team,
  run,
  config,
  canConfigure,
}: {
  viewer: string
  team: string
  run: SyncRunRecord
  config: HubSpotSyncConfig
  canConfigure: boolean
}) => {
  const { t } = useTranslation('hubspotSync')
  const command = useHubSpotSyncCommand(viewer, team)
  const step = useHubSpotSyncCommand(viewer, team)
  const [cursor, setCursor] = useState('')
  const [error, setError] = useState<string | null>(null)
  const review = canConfigure && run.ownedByViewer && run.state === 'review'
  const items = useHubSpotSyncItems(viewer, team, run.id, cursor, review)
  useEffect(() => {
    if (
      !canConfigure ||
      !run.ownedByViewer ||
      !['scanning', 'applying'].includes(run.state) ||
      step.isPending ||
      error
    )
      return
    const timeout = window.setTimeout(() => {
      void step.mutateAsync({ kind: 'step', runId: run.id }).catch((cause: unknown) => {
        if (syncErrorCode(cause) !== 'SYNC_BUSY') setError(syncErrorCode(cause))
      })
    }, 500)
    return () => window.clearTimeout(timeout)
  }, [canConfigure, error, run.id, run.ownedByViewer, run.state, run.updatedAt, step])
  const perform = async (action: 'apply' | 'stop' | 'resume' | 'adopt') => {
    setError(null)
    try {
      await command.mutateAsync({ kind: 'action', runId: run.id, action })
      setCursor('')
    } catch (cause) {
      setError(syncErrorCode(cause))
    }
  }
  return (
    <Section
      title={t(`run.states.${run.state}`)}
      description={t('run.progress', {
        scanned: run.scanned,
        total: run.total,
        review: run.needsReview,
        done: run.done,
      })}
    >
      <p className="text-sm text-[color:var(--tx2)]">{t('run.checkpoint')}</p>
      {run.errorCode || error ? <FormError>{t(syncFailureKey(error ?? run.errorCode))}</FormError> : null}
      {canConfigure ? (
        <FormActions>
          {!['completed', 'stopped', 'failed'].includes(run.state) ? (
            <button
              className="admin-button admin-button-secondary"
              disabled={command.isPending}
              onClick={() => void perform('stop')}
              type="button"
            >
              {t('run.stop')}
            </button>
          ) : null}
          {!run.ownedByViewer && !['completed', 'failed'].includes(run.state) ? (
            <button
              className="admin-button"
              disabled={command.isPending}
              onClick={() => void perform('adopt')}
              type="button"
            >
              {t('run.adopt')}
            </button>
          ) : null}
          {run.ownedByViewer && ['paused', 'stopped'].includes(run.state) ? (
            <button
              className="admin-button"
              disabled={command.isPending}
              onClick={() => void perform('resume')}
              type="button"
            >
              {t('run.resume')}
            </button>
          ) : null}
          {review ? (
            <button
              className="admin-button"
              disabled={command.isPending || run.needsReview > 0}
              onClick={() => void perform('apply')}
              type="button"
            >
              {t('run.syncNow')}
            </button>
          ) : null}
          {error && ['scanning', 'applying'].includes(run.state) ? (
            <button className="admin-button" onClick={() => setError(null)} type="button">
              {t('retry')}
            </button>
          ) : null}
        </FormActions>
      ) : null}
      {items.isLoading && review ? (
        <p className="text-sm text-[color:var(--tx2)]">{t('review.loading')}</p>
      ) : null}
      {items.isError && review ? (
        <FormError>{t(syncFailureKey(syncErrorCode(items.error)))}</FormError>
      ) : null}
      {review
        ? items.data?.items.map((item) => (
            <SyncReview
              config={config}
              item={item}
              key={`${item.id}:${item.source?.stamp}:${item.target?.stamp}:${item.state}`}
              runId={run.id}
              team={team}
              viewer={viewer}
            />
          ))
        : null}
      {review && (cursor || items.data?.nextCursor) ? (
        <FormActions>
          {cursor ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => setCursor('')}
              type="button"
            >
              {t('review.firstPage')}
            </button>
          ) : null}
          {items.data?.nextCursor ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={() => setCursor(items.data!.nextCursor!)}
              type="button"
            >
              {t('review.nextPage')}
            </button>
          ) : null}
        </FormActions>
      ) : null}
    </Section>
  )
}
