import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useComplianceCatalogue } from '../../../../facades/finance-compliance/api'
import { EU_UK_COUNTRY_CODES } from '../../../../facades/finance-entities/api'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { Row, RowList } from '../../../shared/RowList'
import { FinanceReadState } from '../FinanceReadState'

export function CountryExportsCataloguePanel() {
  const { t, i18n } = useTranslation('finance')
  const [countryFilter, setCountryFilter] = useState('')
  const catalogue = useComplianceCatalogue(countryFilter || undefined)

  const countryOptions = useMemo(() => {
    let displayNames: Intl.DisplayNames | undefined
    try {
      displayNames = new Intl.DisplayNames([i18n.language], { type: 'region' })
    } catch {
      displayNames = undefined
    }
    return EU_UK_COUNTRY_CODES.map((code) => ({
      code,
      label: `${displayNames?.of(code) ?? code} (${code})`,
    })).sort((a, b) => a.label.localeCompare(b.label, i18n.language))
  }, [i18n.language])

  const countries = catalogue.data?.countries ?? []

  return (
    <div className="grid min-w-0 gap-4" data-compliance-catalogue>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FormField className="finance-field min-w-[220px]" label={t('compliance.catalogue.countryFilter')}>
          <Select value={countryFilter} onChange={(event) => setCountryFilter(event.target.value)}>
            <option value="">{t('compliance.catalogue.allCountries', { count: EU_UK_COUNTRY_CODES.length })}</option>
            {countryOptions.map((option) => (
              <option key={option.code} value={option.code}>{option.label}</option>
            ))}
          </Select>
        </FormField>
        <p className="text-xs text-[color:var(--tx3)]">
          {t('compliance.catalogue.showingCount', { count: countries.length })}
        </p>
      </div>

      {catalogue.isError ? (
        <FinanceReadState error={catalogue.error} minHeight retry={catalogue.refetch} role="alert" />
      ) : catalogue.isLoading || !catalogue.data ? (
        <FinanceReadState />
      ) : (
        <div className="grid min-w-0 gap-5">
          {countries.map((entry) => (
            <section
              key={entry.countryCode}
              className="grid min-w-0 gap-3"
              data-compliance-country={entry.countryCode}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <CountryFlag country={entry.countryCode} />
                  <h3 className="text-sm font-semibold text-[color:var(--tx)]">{entry.countryName}</h3>
                  <Pill radius="chip" size="sm" tone="outline">{entry.countryCode}</Pill>
                  <Pill radius="chip" size="sm" tone="muted">{entry.currency}</Pill>
                </div>
                <span className="text-xs text-[color:var(--tx2)]">{entry.taxAuthority}</span>
              </div>

              <div className="grid min-w-0 gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-[0.04em] text-[color:var(--tx3)]">
                  {t('compliance.catalogue.exportsHeading')}
                </h4>
                <RowList label={`${entry.countryName} ${t('compliance.catalogue.exportsHeading')}`}>
                  {entry.exports.map((spec) => (
                    <Row
                      key={spec.obligationCode}
                      subtitle={`${spec.authority} · ${spec.dueRuleSummary}`}
                      title={
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span>{spec.title}</span>
                          <Pill radius="chip" size="sm" tone="info" uppercase={false}>
                            {spec.exportDialect}
                          </Pill>
                          <Pill radius="chip" size="sm" tone="muted">{spec.exportFormat.toUpperCase()}</Pill>
                          <Pill radius="chip" size="sm" tone="outline" uppercase={false}>
                            {t(`compliance.cadences.${spec.cadence}`)}
                          </Pill>
                        </span>
                      }
                      wrapTitle
                    />
                  ))}
                </RowList>
              </div>

              <div className="grid min-w-0 gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-[0.04em] text-[color:var(--tx3)]">
                  {t('compliance.catalogue.registersHeading')}
                </h4>
                <RowList label={`${entry.countryName} ${t('compliance.catalogue.registersHeading')}`}>
                  {entry.registers.map((reg) => {
                    const apiTone = reg.supportsAutoApi ? 'success' : 'muted'
                    const apiLabel = reg.apiKind === 'public_open_api'
                      ? t('compliance.catalogue.publicApi')
                      : reg.apiKind === 'keyed_api'
                        ? t('compliance.catalogue.keyedApi')
                        : t('compliance.catalogue.manualPortal')
                    return (
                      <Row
                        key={reg.registerCode}
                        subtitle={
                          <span>
                            {reg.lookupHelp}
                            {' · '}
                            {t('compliance.catalogue.signals', { signals: reg.publishedSignals.join(', ') })}
                          </span>
                        }
                        title={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span>{reg.registerName}</span>
                            <Pill radius="chip" size="sm" tone={apiTone} uppercase={false}>{apiLabel}</Pill>
                          </span>
                        }
                        trailing={
                          <a
                            className="admin-button admin-button-secondary admin-button-compact inline-flex gap-1"
                            href={reg.portalUrlTemplate.replace('{id}', '')}
                            rel="noopener noreferrer"
                            target="_blank"
                          >
                            <span>{t('compliance.actions.openPortal')}</span>
                            <Icon name="arrowUpRight" size="xs" />
                          </a>
                        }
                        wrapTitle
                      />
                    )
                  })}
                </RowList>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  )
}
