import { useTranslation } from 'react-i18next'
import { useActiveFinanceEntity } from '../../../../facades/finance-entities/active-entity'
import type { FinanceEntity } from '../../../../facades/finance-entities/api'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { CountryFlag } from '../../../shared/CountryFlag'

type Props = {
  canPrefill: boolean
  onPrefill: (entity: FinanceEntity) => void
}

export function IssuerEntityBar({ canPrefill, onPrefill }: Props) {
  const { t } = useTranslation('financeNativeIssuer')
  const { t: finance } = useTranslation('finance')
  const open = useOpenRoute()
  const { entities, activeEntity, selectEntity } = useActiveFinanceEntity()

  if (entities.length === 0) return null

  return (
    <section
      aria-label={t('entityBar.label')}
      className="admin-card grid min-w-0 gap-3 p-4"
      data-finance-issuer-entity-bar
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="grid gap-0.5">
          <h3 className="text-sm font-semibold text-[color:var(--tx)]">{t('entityBar.title')}</h3>
          <p className="text-sm text-[color:var(--tx2)]">{t('entityBar.hint')}</p>
        </div>
        <Button
          compact
          onClick={() => { void open(financeSettingsPath('entities')) }}
          variant="secondary"
        >
          {finance('entities.actions.manage')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label={t('entityBar.label')}>
        {entities.map(entity => {
          const selected = activeEntity?.id === entity.id
          return (
            <button
              key={entity.id}
              type="button"
              role="radio"
              aria-checked={selected}
              data-finance-issuer-entity={entity.slug}
              onClick={() => selectEntity(entity.id)}
              className={
                'inline-flex min-h-11 items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-medium transition-colors '
                + (selected
                  ? 'border-[color:var(--accent)] bg-[color:var(--accent-soft,var(--bg-subtle))] text-[color:var(--tx)]'
                  : 'border-[color:var(--sep)] bg-transparent text-[color:var(--tx2)] hover:text-[color:var(--tx)]')
              }
            >
              <CountryFlag country={entity.countryCode} />
              <span className="truncate">{entity.name}</span>
              <span className="text-xs opacity-80">{`${entity.countryCode} · ${entity.currency}`}</span>
            </button>
          )
        })}
      </div>
      {canPrefill && activeEntity ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[color:var(--sep)] pt-3">
          <p className="text-sm text-[color:var(--tx2)]">
            {t('entityBar.prefillHint', { name: activeEntity.name, country: activeEntity.countryCode })}
          </p>
          <Button
            className="min-h-11"
            onClick={() => onPrefill(activeEntity)}
            variant="secondary"
          >
            {t('entityBar.prefillAction')}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
