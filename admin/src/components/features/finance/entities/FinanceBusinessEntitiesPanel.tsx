import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  createFinanceEntity,
  financeEntityErrorKey,
  updateFinanceEntity,
  useFinanceEntities,
  type FinanceEntity,
  type FinanceEntityCreateInput,
  type FinanceEntityErrorKey,
} from '../../../../facades/finance-entities/api'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { useApiClient } from '../../../../providers/ApiClientProvider'
import { Button } from '../../../primitives/Button'
import { Pill } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Row, RowList } from '../../../shared/RowList'
import { FinanceReadState } from '../FinanceReadState'
import { FinanceEntityForm } from './FinanceEntityForm'

type Notice =
  | { kind: 'status'; key: 'created' | 'defaultUpdated' | 'archived' }
  | { kind: 'error'; key: FinanceEntityErrorKey }

export function useEntitySettings() {
  const { t } = useTranslation('finance')
  const api = useApiClient()
  const open = useOpenRoute()
  const query = useFinanceEntities()
  const [showForm, setShowForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | undefined>()
  const pending = useRef(false)

  const handleCreate = async (input: FinanceEntityCreateInput) => {
    if (!query.canUse() || pending.current) return
    pending.current = true
    setBusy(true)
    setNotice(undefined)
    try {
      await createFinanceEntity(api, input, query.canUse)
      setShowForm(false)
      setNotice({ kind: 'status', key: 'created' })
      query.refetch()
    } catch (error) {
      setNotice({ kind: 'error', key: financeEntityErrorKey(error) })
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  const handleUpdate = async (
    entity: FinanceEntity,
    patch: { isDefault?: boolean; archived?: boolean },
    successKey: 'defaultUpdated' | 'archived',
  ) => {
    if (!query.canUse() || pending.current) return
    pending.current = true
    setBusy(true)
    setBusyId(entity.id)
    setNotice(undefined)
    try {
      await updateFinanceEntity(api, entity.id, patch, query.canUse)
      setNotice({ kind: 'status', key: successKey })
      query.refetch()
    } catch (error) {
      setNotice({ kind: 'error', key: financeEntityErrorKey(error) })
    } finally {
      pending.current = false
      setBusy(false)
      setBusyId(null)
    }
  }

  const entitySubtitle = (entity: FinanceEntity) => {
    const parts = [t(`entities.kinds.${entity.entityKind}`)]
    if (entity.legalForm) parts.push(entity.legalForm)
    parts.push(entity.currency)
    if (entity.vatNumber) parts.push(t('entities.vatLabel', { number: entity.vatNumber }))
    return parts.join(' · ')
  }

  return { t, open, query, showForm, setShowForm, busy, busyId, notice, setNotice,
    handleCreate, handleUpdate, entitySubtitle }
}

export function FinanceBusinessEntitiesPanel() {
  const { t, open, query, showForm, setShowForm, busy, busyId, notice, setNotice,
    handleCreate, handleUpdate, entitySubtitle } = useEntitySettings()
  if (query.isError) {
    return (
      <FinanceReadState
        message={t(`entities.errors.${financeEntityErrorKey(query.error)}`)}
        minHeight
        retry={query.refetch}
        role="alert"
      />
    )
  }

  const data = query.data
  if (!data || !query.canUse()) return <FinanceReadState />

  const entities = data.entities.filter((entity) => !entity.archivedAt)
  const defaultId = data.defaultEntityId

  return (
    <section className="grid min-w-0 gap-4" data-finance-entities data-nessie-private>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid max-w-2xl gap-1">
          <h2 className="text-base font-semibold text-[color:var(--tx)]">{t('entities.title')}</h2>
          <p className="text-sm text-[color:var(--tx2)]">{t('entities.intro')}</p>
        </div>
        {!showForm && (
          <Button
            className="min-h-11"
            disabled={busy}
            onClick={() => { setNotice(undefined); setShowForm(true) }}
            variant="primary"
          >
            {t('entities.actions.add')}
          </Button>
        )}
      </div>

      {notice?.kind === 'status' && (
        <p className="text-sm text-[color:var(--tx)]" role="status">
          {t(`entities.status.${notice.key}`)}
        </p>
      )}
      {notice?.kind === 'error' && !showForm && (
        <p className="text-sm text-[color:var(--danger-text)]" role="alert">
          {t(`entities.errors.${notice.key}`)}
        </p>
      )}

      {showForm && (
        <FinanceEntityForm
          busy={busy}
          error={notice?.kind === 'error' ? t(`entities.errors.${notice.key}`) : undefined}
          isFirst={entities.length === 0}
          onCancel={() => { setShowForm(false); setNotice(undefined) }}
          onSubmit={handleCreate}
        />
      )}

      {entities.length === 0 ? (
        <p className="text-sm text-[color:var(--tx2)]" role="status">
          {t('entities.empty')}
        </p>
      ) : (
        <RowList label={t('entities.title')}>
          {entities.map((entity) => {
            const isDefault = entity.isDefault || entity.id === defaultId
            const rowBusy = busy && busyId === entity.id
            return (
              <Row
                key={entity.id}
                data={{ 'data-finance-entity-id': entity.id }}
                leading={<CountryFlag country={entity.countryCode} />}
                subtitle={entitySubtitle(entity)}
                title={
                  <span className="inline-flex flex-wrap items-center gap-2">
                    <span>{entity.name}</span>
                    <Pill radius="chip" size="sm" tone="outline">{entity.countryCode}</Pill>
                    <Pill radius="chip" size="sm" tone="muted">{entity.currency}</Pill>
                    {isDefault && (
                      <Pill radius="chip" size="sm" tone="accent">{t('entities.defaultBadge')}</Pill>
                    )}
                  </span>
                }
                trailing={
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      compact
                      disabled={busy}
                      onClick={() => {
                        void open(financeSettingsPath('issuer', `entityId=${encodeURIComponent(entity.id)}`))
                      }}
                      variant="secondary"
                    >
                      {t('entities.actions.invoiceSettings')}
                    </Button>
                    <Button
                      compact
                      disabled={busy}
                      onClick={() => {
                        void open(`/finance/live/compliance?entityId=${encodeURIComponent(entity.id)}`)
                      }}
                      variant="secondary"
                    >
                      {t('compliance.actions.entityCalendar')}
                    </Button>
                    {!isDefault && (
                      <Button
                        compact
                        disabled={busy}
                        loading={rowBusy}
                        onClick={() => { void handleUpdate(entity, { isDefault: true }, 'defaultUpdated') }}
                        variant="secondary"
                      >
                        {t('entities.actions.setDefault')}
                      </Button>
                    )}
                    <Button
                      compact
                      disabled={busy}
                      loading={rowBusy}
                      onClick={() => { void handleUpdate(entity, { archived: true }, 'archived') }}
                      variant="secondary"
                    >
                      {t('entities.actions.archive')}
                    </Button>
                  </div>
                }
                wrapTitle
              />
            )
          })}
        </RowList>
      )}
    </section>
  )
}
