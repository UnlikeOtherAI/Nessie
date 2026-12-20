import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { NativeActionContext } from '../../../../facades/finance-native-actions/contracts'
import { invoiceFieldGroups, creditFieldGroups } from '../../../../facades/finance-native-actions/fields'
import type { NativeActionBuffer } from '../../../../facades/finance-native-actions/model'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { FinanceCatalogueField } from '../FinanceCatalogue'
import { Section } from '../../../shared/PageBody'

type Props = { context: NativeActionContext; buffer: NativeActionBuffer; step: number; disabled: boolean
  change: (next: (current: NativeActionBuffer) => NativeActionBuffer) => void }
export const NativeFactsForm = ({ context, buffer, step, disabled, change }: Props) => {
  const { t, i18n } = useTranslation('financeNativeActions')
  const regionNames = useMemo(() => {
    try { return new Intl.DisplayNames([i18n.language], { type: 'region' }) } catch { return undefined }
  }, [i18n.language])
  const groups = context.kind === 'invoice' ? invoiceFieldGroups : creditFieldGroups
  const fields = groups[step] ?? []
  const edit = (key: string, value: string) => change(current => ({ ...current,
    fields: { ...current.fields, [key]: value } }))
  const optionLabel = (field: (typeof fields)[number], id: string) => {
    if (field.rawOptionLabels) return id
    if (field.countryOptions) {
      const display = regionNames?.of(id)
      return display ? `${display} (${id})` : id
    }
    return t('options.' + id)
  }
  return <div className="grid min-w-0 gap-6">
    {step === 0 ? <>
      <p>{t(context.kind === 'invoice' ? 'supportedInvoice' : 'supportedCredit')}</p>
      <FormField label={t('series')} required>
        <Select className="min-h-11" disabled={disabled} value={buffer.fields.seriesId ?? ''}
          onChange={event => edit('seriesId', event.target.value)}>
          <option value="">{t('choose')}</option>
          {context.series.filter(row => row.kind === context.kind && row.ledgerId === context.ledgerId
            && row.issuerId === context.issuer.configuration.reference.issuerId).map(row =>
            <option key={row.id} value={row.id}>{row.prefix || t('numberOnlySeries')}</option>)}
        </Select>
      </FormField>
    </> : null}
    <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {fields.map(field => <FinanceCatalogueField key={field.key} disabled={disabled}
        field={{ id: field.key, label: t('fields.' + field.key), value: buffer.fields[field.key] ?? '',
          control: field.options ? 'choice' : field.control ?? 'text', required: !field.optional,
          options: field.options?.map(id => ({ id, label: optionLabel(field, id) })) ?? [] }}
        choose={field.optional ? t('notRecorded') : t('choose')} maxLength={field.key === 'reason' ? 500 : 4000}
        onChange={value => edit(field.key, value)} />)}
    </div>
    <p className="text-sm text-[color:var(--tx3)]">{t('rawInputHint')}</p>
    {context.kind === 'credit' && step === 0 ? <Section title={t('reductionLines')} description={t('reductionHint')}>
      <div className="grid gap-6">{context.original.content.lines.map(original => {
        const line = buffer.lines.find(row => row.lineId === original.lineId)
        const remaining = context.remainingLines.find(row => row.lineId === original.lineId)
        const updateLine = (patch: Partial<NativeActionBuffer['lines'][number]>) => change(current => {
          const exists = current.lines.find(row => row.lineId === original.lineId)
          const next = { lineId: original.lineId, selected: false, netAmount: '', quantity: '', ...exists, ...patch }
          return { ...current, lines: [...current.lines.filter(row => row.lineId !== original.lineId), next] }
        })
        return <fieldset className="grid min-w-0 gap-3" key={original.lineId}>
          <legend className="break-words font-medium">{original.description.value}</legend>
          <label className="flex min-h-11 items-center gap-3"><input type="checkbox" disabled={disabled || !remaining}
            checked={line?.selected ?? false} onChange={event => updateLine({ selected: event.target.checked })} />
            {t('selectLine')}</label>
          <p className="break-words text-sm">{remaining ? t('remainingNet', {
            currency: context.original.calculation.currency, amount: remaining.netAmount }) : t('missingCapacity')}</p>
          {line?.selected ? <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <FormField label={t('reductionNet')} required><Input className="min-h-11" inputMode="decimal" type="text"
              disabled={disabled} value={line.netAmount} maxLength={100}
              onChange={event => updateLine({ netAmount: event.target.value })} /></FormField>
            <FormField label={t('quantity')} required><Input className="min-h-11" inputMode="decimal" type="text"
              disabled={disabled} value={line.quantity} maxLength={100}
              onChange={event => updateLine({ quantity: event.target.value })} /></FormField>
          </div> : null}
        </fieldset>
      })}</div>
    </Section> : null}
  </div>
}
