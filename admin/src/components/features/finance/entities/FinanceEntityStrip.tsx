import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import { useFinanceEntities } from '../../../../facades/finance-entities/api'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { CountryFlag } from '../../../shared/CountryFlag'

export function FinanceEntityStrip() {
  const { t } = useTranslation('finance')
  const query = useFinanceEntities()
  const { activeEntityId, selectEntity } = useActiveFinanceEntity()
  const open = useOpenRoute()

  if (query.isError || !query.data || !query.canUse()) return null

  const entities = query.data.entities.filter((entity) => !entity.archivedAt)
  const defaultId = query.data.defaultEntityId
  const selectedId = activeEntityId ?? defaultId
  const openEntities = () => {
    void open(financeSettingsPath('entities'))
  }

  if (entities.length === 0) {
    return (
      <div className="flex flex-wrap items-center gap-2" data-finance-entity-strip>
        <Button className="min-h-11" onClick={openEntities} variant="secondary">
          {t('entities.actions.add')}
        </Button>
      </div>
    )
  }

  return (
    <section
      aria-label={t('entities.title')}
      className="flex flex-wrap items-center justify-between gap-2"
      data-finance-entity-strip
      data-nessie-private
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2" role="radiogroup" aria-label={t('entities.title')}>
        {entities.map((entity) => {
          const isSelected = entity.id === selectedId
          return (
            <button
              key={entity.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              data-testid={`finance-entity-chip-${entity.slug}`}
              onClick={() => selectEntity(entity.id)}
              className={
                'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors '
                + (isSelected
                  ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft,var(--bg-subtle))] text-[color:var(--tx)]'
                  : 'border-[color:var(--sep)] bg-transparent text-[color:var(--tx2)] hover:text-[color:var(--tx)]')
              }
            >
              <CountryFlag country={entity.countryCode} />
              <span className="truncate">{entity.name}</span>
              <span className="opacity-80">{`${entity.countryCode} · ${entity.currency}`}</span>
            </button>
          )
        })}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {selectedId ? (
          <Button
            className="min-h-11 shrink-0"
            onClick={() => { void open(financeSettingsPath('issuer', `entityId=${encodeURIComponent(selectedId)}`)) }}
            variant="secondary"
          >
            {t('entities.actions.invoiceSettings')}
          </Button>
        ) : null}
        <Button
          className="min-h-11 shrink-0"
          onClick={() => {
            const path = selectedId
              ? `/finance/live/compliance?entityId=${encodeURIComponent(selectedId)}`
              : '/finance/live/compliance'
            void open(path)
          }}
          variant="secondary"
        >
          {t('compliance.actions.openCompliance')}
        </Button>
        <Button className="min-h-11 shrink-0" onClick={openEntities} variant="secondary">
          {t('entities.actions.manage')}
        </Button>
      </div>
    </section>
  )
}
