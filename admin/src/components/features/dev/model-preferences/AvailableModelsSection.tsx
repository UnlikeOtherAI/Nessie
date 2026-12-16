import type { DevModelAvailable } from '@nessie/schemas/dev-model-preferences'
import { useTranslation } from 'react-i18next'

import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { Notice } from '../../../primitives/Notice'
import { Pill } from '../../../primitives/Pill'
import { ModelVendorLogo } from './ModelVendorLogo'

const formatRelativeSeen = (iso: string, t: ReturnType<typeof useTranslation<'dev'>>['t']): string => {
  const diffMs = Math.max(0, Date.now() - Date.parse(iso))
  if (!Number.isFinite(diffMs)) return t('modelPreferences.models.offline')
  const minutes = Math.floor(diffMs / 60_000)
  if (minutes < 1) return t('modelPreferences.models.offlineRecent')
  if (minutes < 60) return t('modelPreferences.models.offlineMinutes', { count: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('modelPreferences.models.offlineHours', { count: hours })
  const days = Math.floor(hours / 24)
  return t('modelPreferences.models.offlineDays', { count: days })
}

export const AvailableModelsSection = ({
  loading,
  connectedComputers,
  discoveryIncomplete = false,
  models,
  canEdit,
  onAddForModel,
}: {
  loading: boolean
  connectedComputers: number
  discoveryIncomplete?: boolean
  models: readonly DevModelAvailable[]
  canEdit: boolean
  onAddForModel: (model: DevModelAvailable) => void
}) => {
  const { t } = useTranslation('dev')
  const openRoute = useOpenRoute()

  if (loading) {
    return (
      <section aria-busy="true" className="grid gap-2">
        <div className="flex min-h-9 items-center gap-3">
          <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.models.title')}</h2>
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(236px,1fr))] gap-2">
          {Array.from({ length: 6 }, (_, index) => (
            <div
              className="grid grid-cols-[24px_1fr_auto] items-center gap-x-2.5 gap-y-1 rounded-[10px] border border-[color:var(--sep)] bg-[color:var(--panel)] p-2.5 pl-3"
              key={index}
            >
              <span className="h-[22px] w-[22px] animate-pulse rounded bg-[color:var(--overlay)]" />
              <span className="h-3 w-24 animate-pulse rounded bg-[color:var(--overlay)]" />
              <span />
              <span className="col-span-2 col-start-2 h-3 w-32 animate-pulse rounded bg-[color:var(--overlay)]" />
              <span className="col-span-2 col-start-2 mt-1 h-3 w-36 animate-pulse rounded bg-[color:var(--overlay)]" />
            </div>
          ))}
        </div>
      </section>
    )
  }

  if (connectedComputers === 0 && models.length === 0) {
    return (
      <section className="grid gap-2" data-testid="dev-model-prefs-empty-computers">
        <div className="flex min-h-9 items-center gap-3">
          <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.models.title')}</h2>
        </div>
        {discoveryIncomplete ? (
          <Notice role="status" tone="warning">
            {t('modelPreferences.models.discoveryIncomplete')}
          </Notice>
        ) : null}
        <div className="flex flex-wrap items-center gap-4 rounded-[14px] border border-dashed border-[color:var(--border-strong)] p-5">
          <div className="min-w-[240px] flex-1 space-y-1">
            <p className="text-sm font-semibold text-[color:var(--tx)]">{t('modelPreferences.empty.title')}</p>
            <p className="max-w-[68ch] text-sm text-[color:var(--tx2)]">{t('modelPreferences.empty.body')}</p>
          </div>
          <button
            className="inline-flex h-11 md:h-9 items-center justify-center rounded-lg border border-[color:var(--sep)] bg-[color:var(--panel)] px-3 text-sm font-semibold text-[color:var(--tx)] hover:border-[color:var(--border-strong)]"
            onClick={() => { void openRoute('/admin/computers') }}
            type="button"
          >
            {t('modelPreferences.empty.openComputers')}
          </button>
        </div>
      </section>
    )
  }

  const onlineCount = models.filter((model) => model.online).length
  const summary = onlineCount === models.length
    ? t('modelPreferences.models.summaryAll', { count: onlineCount, computers: connectedComputers })
    : t('modelPreferences.models.summaryPartial', {
      online: onlineCount, total: models.length, computers: connectedComputers,
    })

  return (
    <section className="grid gap-2" data-testid="dev-model-prefs-available">
      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-[15px] font-semibold text-[color:var(--tx)]">{t('modelPreferences.models.title')}</h2>
        <span className="text-[13px] text-[color:var(--tx3)]">{summary}</span>
      </div>
      {discoveryIncomplete ? (
        <Notice role="status" tone="warning">
          {t('modelPreferences.models.discoveryIncomplete')}
        </Notice>
      ) : null}
      <div
        className="flex gap-2 overflow-x-auto pb-1.5 snap-x md:grid md:grid-cols-[repeat(auto-fill,minmax(236px,1fr))] md:overflow-visible md:pb-0"
        role="list"
      >
        {models.map((model) => (
          <div
            className="grid min-w-[244px] shrink-0 snap-center grid-cols-[24px_1fr_auto] content-start items-center gap-x-2.5 gap-y-0.5 rounded-[10px] border border-[color:var(--sep)] bg-[color:var(--panel)] py-2.5 pr-1.5 pl-3 md:min-w-0"
            data-testid={`available-model-${model.slug}`}
            key={model.slug}
            role="listitem"
          >
            <ModelVendorLogo muted={!model.online} name={model.displayName} vendor={model.vendor} />
            <span className={`truncate text-sm font-semibold text-[color:var(--tx)] ${model.online ? '' : 'opacity-60'}`}>
              {model.displayName}
            </span>
            {canEdit ? (
              <button
                aria-label={t('modelPreferences.models.addRowFor', { name: model.displayName })}
                className="inline-grid h-11 w-11 md:h-7 md:w-7 shrink-0 place-items-center rounded-lg text-[color:var(--tx3)] hover:bg-[color:var(--overlay-weak)] hover:text-[color:var(--tx)]"
                onClick={() => onAddForModel(model)}
                title={t('modelPreferences.models.addRowFor', { name: model.displayName })}
                type="button"
              >
                <Icon name="plus" size="sm" />
              </button>
            ) : <span />}
            <div className="col-span-2 col-start-2 flex items-center gap-1.5 text-xs text-[color:var(--tx3)]">
              <span
                aria-hidden="true"
                className={`h-[7px] w-[7px] shrink-0 rounded-full ${model.online
                  ? 'bg-[color:var(--success)]'
                  : 'border-[1.5px] border-[color:var(--tx3)] bg-transparent'}`}
              />
              <span className="truncate">
                {model.online
                  ? (model.where || t('modelPreferences.models.computers', { count: model.onlineComputers }))
                  : formatRelativeSeen(model.lastSeenAt, t)}
              </span>
            </div>
            <div className={`col-span-2 col-start-2 mt-1 flex flex-wrap gap-1 ${model.online ? '' : 'opacity-60'}`}>
              {model.efforts.length > 0 ? (
                model.efforts.map((effort) => (
                  <Pill
                    className="font-mono text-[10.5px]"
                    key={effort}
                    radius="chip"
                    size="sm"
                    tone="muted"
                  >
                    {effort}
                  </Pill>
                ))
              ) : (
                <Pill radius="chip" size="sm" tone="outline">
                  {t('modelPreferences.models.fixedEffort')}
                </Pill>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
