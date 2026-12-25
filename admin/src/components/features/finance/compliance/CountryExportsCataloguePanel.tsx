import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useComplianceCatalogue } from '../../../../facades/finance-compliance/api'
import { EU_UK_COUNTRY_CODES } from '../../../../facades/finance-entities/api'
import { Icon } from '../../../primitives/icons'
import { Pill } from '../../../primitives/Pill'
import { CountryFlag } from '../../../shared/CountryFlag'
import { Select } from '../../../shared/FormControls'
import { FormField } from '../../../shared/FormField'
import { RowList } from '../../../shared/RowList'
import { ComplianceRow } from './ComplianceRow'
import { FinanceMobileDisclosure } from '../FinanceMobileDisclosure'
import { FinanceReadState } from '../FinanceReadState'

export function CountryExportsCataloguePanel() {
  const { t, i18n } = useTranslation('finance')
  const [countryFilter, setCountryFilter] = useState('')
  const catalogue = useComplianceCatalogue(countryFilter || undefined)

  const displayNames = useMemo(() => {
    try {
      return new Intl.DisplayNames([i18n.language], { type: 'region' })
    } catch {
      return undefined
    }
  }, [i18n.language])

  const countryOptions = useMemo(() => (
    EU_UK_COUNTRY_CODES.map((code) => ({
      code,
      label: `${displayNames?.of(code) ?? code} (${code})`,
    })).sort((a, b) => a.label.localeCompare(b.label, i18n.language))
  ), [displayNames, i18n.language])

  const countries = catalogue.data?.countries ?? []

  return (
    <div className="grid min-w-0 gap-4" data-compliance-catalogue>
      <FinanceMobileDisclosure label={t('compliance.catalogue.countryFilter')}
        detail={countryOptions.find(country => country.code === countryFilter)?.label}>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <FormField className="finance-field min-w-0 sm:min-w-[220px]" label={t('compliance.catalogue.countryFilter')}>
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
      </FinanceMobileDisclosure>

      {catalogue.isError ? (
        <FinanceReadState error={catalogue.error} minHeight retry={catalogue.refetch} role="alert" />
      ) : catalogue.isLoading || !catalogue.data ? (
        <FinanceReadState />
      ) : (
        <div className="grid min-w-0 gap-5">
          {countries.map((entry) => {
            const countryLabel = displayNames?.of(entry.countryCode) ?? entry.countryName
            return (
            <section
              key={entry.countryCode}
              className="grid min-w-0 gap-3"
              data-compliance-country={entry.countryCode}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <CountryFlag country={entry.countryCode} />
                  <h3 className="text-sm font-semibold text-[color:var(--tx)]">{countryLabel}</h3>
                  <Pill radius="chip" size="sm" tone="outline">{entry.countryCode}</Pill>
                  <Pill radius="chip" size="sm" tone="muted">{entry.currency}</Pill>
                </div>
                <span className="text-xs text-[color:var(--tx2)]" lang="en">{entry.taxAuthority}</span>
              </div>

              <div className="grid min-w-0 gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-[0.04em] text-[color:var(--tx3)]">
                  {t('compliance.catalogue.exportsHeading')}
                </h4>
                <RowList label={`${countryLabel} ${t('compliance.catalogue.exportsHeading')}`}>
                  {entry.exports.map((spec) => (
                    <ComplianceRow
                      key={spec.obligationCode}
                      subtitle={
                        <span>
                          <span>{t('compliance.fields.authority')}:</span>{' '}
                          <span lang="en">{spec.authority}</span>
                          {' · '}
                          <span lang="en">{spec.dueRuleSummary}</span>
                        </span>
                      }
                      title={
                        <span className="inline-flex flex-wrap items-center gap-2">
                          <span lang="en">{spec.title}</span>
                          <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
                            {t(`compliance.categories.${spec.category}`, {
                              defaultValue: spec.category,
                            })}
                          </Pill>
                          <Pill radius="chip" size="sm" tone="info" uppercase={false}>
                            <span lang="en">{spec.exportDialect}</span>
                          </Pill>
                          <Pill radius="chip" size="sm" tone="muted" uppercase={false}>
                            {t(`compliance.formats.${spec.exportFormat}`, {
                              defaultValue: spec.exportFormat.toUpperCase(),
                            })}
                          </Pill>
                          <Pill radius="chip" size="sm" tone="outline" uppercase={false}>
                            {t(`compliance.cadences.${spec.cadence}`, {
                              defaultValue: spec.cadence,
                            })}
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
                <RowList label={`${countryLabel} ${t('compliance.catalogue.registersHeading')}`}>
                  {entry.registers.map((reg) => {
                    const apiTone = reg.supportsAutoApi ? 'success' : 'muted'
                    const apiLabel = t(`compliance.apiKinds.${reg.apiKind}`)
                    const signalText = reg.publishedSignals
                      .map((sig) => t(`compliance.signals.${sig}`, {
                        defaultValue: sig.replace(/_/g, ' '),
                      }))
                      .join(', ')
                    return (
                      <ComplianceRow
                        key={reg.registerCode}
                        subtitle={
                          <span>
                            <span>{t('compliance.fields.externalCompanyId')}:</span>{' '}
                            <span lang="en">{reg.lookupHelp}</span>
                            {' · '}
                            {t('compliance.catalogue.signals', { signals: signalText })}
                          </span>
                        }
                        title={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <span lang="en">{reg.registerName}</span>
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
            )
          })}
        </div>
      )}
    </div>
  )
}
