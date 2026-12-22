import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity, withFinanceEntityParam } from '../../../../facades/finance-entities/active-entity'
import { useFinanceEntities } from '../../../../facades/finance-entities/api'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { FinanceMobileDisclosure } from '../FinanceMobileDisclosure'
import { CountryFlag } from '../../../shared/CountryFlag'

export function FinanceEntityStrip() {
  const { t } = useTranslation('finance')
  const query = useFinanceEntities()
  const { activeEntity, activeEntityId, entitySelectionInvalid, selectEntity } = useActiveFinanceEntity()
  const open = useOpenRoute()

  if (query.isError || !query.data || !query.canUse()) return null

  const entities = query.data.entities.filter((entity) => !entity.archivedAt)
  const selectedId = entitySelectionInvalid ? null : (activeEntity?.id ?? null)
  const openEntities = () => {
    void open(withFinanceEntityParam(financeSettingsPath('entities'), activeEntityId, entitySelectionInvalid))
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
      className="grid min-w-0 gap-2 md:flex md:flex-wrap md:items-center md:justify-between"
      data-finance-entity-strip
      data-nessie-private
    >
      <FinanceMobileDisclosure label={t('entities.title')} detail={activeEntity
        ? [activeEntity.name, activeEntity.countryCode, activeEntity.currency].join(' · ')
        : t('compliance.errors.invalid')}>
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
                  'inline-flex min-h-11 min-w-0 max-w-full items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors '
                  + (isSelected
                    ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft,var(--bg-subtle))] text-[color:var(--tx)]'
                    : 'border-[color:var(--sep)] bg-transparent text-[color:var(--tx2)] hover:text-[color:var(--tx)]')
                }
              >
                <CountryFlag country={entity.countryCode} />
                <span className="truncate">{entity.name}</span>
                <span className="shrink-0 opacity-80">{`${entity.countryCode} · ${entity.currency}`}</span>
              </button>
            )
          })}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {selectedId ? (
            <Button
              className="admin-button-wrap min-h-11 max-w-full"
              onClick={() => { void open(financeSettingsPath('issuer', `entityId=${encodeURIComponent(selectedId)}`)) }}
              variant="secondary"
            >
              {t('entities.actions.invoiceSettings')}
            </Button>
          ) : null}
          <Button
            className="admin-button-wrap min-h-11 max-w-full"
            onClick={() => {
              void open(withFinanceEntityParam('/finance/live/compliance', activeEntityId, entitySelectionInvalid))
            }}
            variant="secondary"
          >
            {t('compliance.actions.openCompliance')}
          </Button>
          <Button className="admin-button-wrap min-h-11 max-w-full" onClick={openEntities} variant="secondary">
            {t('entities.actions.manage')}
          </Button>
        </div>
      </FinanceMobileDisclosure>
    </section>
  )
}
