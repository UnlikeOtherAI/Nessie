import { useTranslation } from 'react-i18next'
import { useFinanceEntities } from '../../../../facades/finance-entities/api'
import { financeSettingsPath } from '../../../../navigation/finance-settings-paths'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Button } from '../../../primitives/Button'
import { Pill } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'

export function FinanceEntityStrip() {
  const { t } = useTranslation('finance')
  const query = useFinanceEntities()
  const open = useOpenRoute()

  if (query.isError || !query.data || !query.canUse()) return null

  const entities = query.data.entities.filter((entity) => !entity.archivedAt)
  const defaultId = query.data.defaultEntityId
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
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {entities.map((entity) => {
          const isDefault = entity.isDefault || entity.id === defaultId
          return (
            <Pill
              key={entity.id}
              className="gap-1.5"
              data-testid={`finance-entity-chip-${entity.slug}`}
              height="control"
              radius="capsule"
              size="md"
              tone={isDefault ? 'accent' : 'outline'}
              uppercase={false}
            >
              <CountryFlag country={entity.countryCode} />
              <span className="truncate">{entity.name}</span>
              <span className="opacity-80">{`${entity.countryCode} · ${entity.currency}`}</span>
            </Pill>
          )
        })}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button
          className="min-h-11 shrink-0"
          onClick={() => { void open('/finance/live/compliance') }}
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
