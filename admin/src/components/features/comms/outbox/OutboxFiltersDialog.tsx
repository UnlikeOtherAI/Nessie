import { OutboxDeliveryFilterSchema, type OutboxDeliveryFilter } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { Switch } from '../../../primitives/Switch'
import { Dialog } from '../../../shared/Dialog'
import { FormField } from '../../../shared/FormField'
import type { OutboxCriteria, OutboxRequest } from '../../../../facades/comms/outbox-model'

/**
 * Filter sheet/dialog opened from the top-right filter icon in Outbox.
 * Holds Mine, Requests, Email outcome (for Sent), and Sales lifecycle clearing.
 */
export const OutboxFiltersDialog = ({
  criteria,
  onChangeDelivery,
  onChangeRequest,
  onClearAll,
  onClearLifecycle,
  onClose,
  onToggleMine,
  open,
  requests,
  stageLabel,
}: {
  criteria: OutboxCriteria
  onChangeDelivery: (delivery: OutboxDeliveryFilter | undefined) => void
  onChangeRequest: (requestId: string | undefined) => void
  onClearAll: () => void
  onClearLifecycle: () => void
  onClose: () => void
  onToggleMine: () => void
  open: boolean
  requests: readonly OutboxRequest[]
  stageLabel?: string | undefined
}) => {
  const { t } = useTranslation('commsOutbox')
  const { t: comms } = useTranslation('comms')
  const hasFilters = Boolean(criteria.mine || criteria.request || criteria.delivery || criteria.lifecycle)
  return (
    <Dialog
      footer={
        <div className="flex items-center justify-between gap-2 border-t border-[color:var(--sep)] pt-3">
          {hasFilters ? (
            <button
              className="admin-button admin-button-secondary"
              onClick={onClearAll}
              type="button"
            >
              {t('filters.clear')}
            </button>
          ) : <span />}
          <button
            className="admin-button admin-button-primary"
            onClick={onClose}
            type="button"
          >
            {t('filters.done')}
          </button>
        </div>
      }
      onClose={onClose}
      open={open}
      size="md"
      title={t('filters.title')}
    >
      <div className="flex flex-col gap-4 py-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-medium text-[color:var(--tx)]">{comms('views.mine')}</span>
          <Switch
            checked={Boolean(criteria.mine)}
            label={comms('views.mine')}
            onChange={onToggleMine}
          />
        </div>

        {requests.length > 0 || criteria.request ? (
          <FormField label={t('menu.requests')}>
            <select
              aria-label={t('menu.requests')}
              className="admin-input w-full"
              onChange={(event) => onChangeRequest(event.target.value || undefined)}
              value={criteria.request ?? ''}
            >
              <option value="">{t('filters.allRequests')}</option>
              {requests.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.title}</option>
              ))}
            </select>
          </FormField>
        ) : null}

        {criteria.view === 'sent' && !criteria.allStatuses ? (
          <FormField label={t('tracking.outcome')}>
            <select
              aria-label={t('tracking.outcome')}
              className="admin-input w-full"
              onChange={(event) => {
                const outcome = OutboxDeliveryFilterSchema.safeParse(event.target.value)
                onChangeDelivery(outcome.success ? outcome.data : undefined)
              }}
              value={criteria.delivery ?? ''}
            >
              <option value="">{t('sales.all')}</option>
              {OutboxDeliveryFilterSchema.options.map((outcome) => (
                <option key={outcome} value={outcome}>
                  {t(outcome === 'loaded' ? 'tracking.imageLoaded'
                    : outcome === 'bounced' ? 'tracking.emailBounced'
                      : outcome === 'failed' ? 'tracking.otherBounce' : `tracking.${outcome}`)}
                </option>
              ))}
            </select>
          </FormField>
        ) : null}

        {criteria.lifecycle ? (
          <div className="flex items-center justify-between gap-2 rounded-md border border-[color:var(--sep)] px-3 py-2 text-sm">
            <span className="min-w-0 truncate text-[color:var(--tx2)]">
              {t('sales.title')}: <strong className="text-[color:var(--tx)]">{stageLabel ?? criteria.lifecycle}</strong>
            </span>
            <button
              className="shrink-0 text-xs font-medium text-[color:var(--lnk)] underline"
              onClick={onClearLifecycle}
              type="button"
            >
              {t('filters.clear')}
            </button>
          </div>
        ) : null}
      </div>
    </Dialog>
  )
}
