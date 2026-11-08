import { draftFieldLabels, draftTaxLabels } from './labels'
import { useTranslation } from 'react-i18next'
import type { DraftBuffer, DraftLineBuffer } from '../../../../facades/finance-drafts/model'
import { lineBuffer, newLine } from '../../../../facades/finance-drafts/model'
import { draftFieldId } from '../../../../facades/finance-drafts/validation'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'
import { Section } from '../../../shared/PageBody'
export const DraftLines = ({ buffer, disabled, change, errors }: {
  buffer: DraftBuffer; disabled: boolean; change: (lines: DraftLineBuffer[]) => void; errors?: Record<string, string>
}) => {
  const { t } = useTranslation('finance')
  const lines = buffer.lines ?? buffer.base?.lines.map(lineBuffer) ?? []
  const update = (index: number, patch: Partial<DraftLineBuffer>) =>
    change(lines.map((line, i) => i === index ? { ...line, ...patch } : line))
  return <Section title={t('drafts.lines')} description={t('drafts.moneyHint')}>
    {lines.map((line, index) => <Section key={line.id} title={t('drafts.line', { number: index + 1 })}
      actions={!disabled ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
        onClick={() => change(lines.filter((_, i) => i !== index))}>{t('drafts.removeLine')}</button> : undefined}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">{(['description', 'quantity', 'unitPrice', 'discountPercent'] as const)
        .map(key => <FormField key={key} label={t(draftFieldLabels[key])}
          id={errors ? draftFieldId('lines.' + index + '.' + key) : undefined}
          error={errors?.['lines.' + index + '.' + key]}><Input disabled={disabled}
          inputMode={key === 'description' ? 'text' : 'decimal'} value={line[key]}
          onChange={event => update(index, { [key]: event.target.value })} /></FormField>)}
        <FormField label={t('drafts.fields.tax')} id={errors ? draftFieldId('lines.' + index + '.mode') : undefined}
          error={errors?.['lines.' + index + '.mode']}><Select disabled={disabled} value={line.mode}
          onChange={event => { const mode = event.target.value as DraftLineBuffer['mode']; update(index, { mode,
            components: mode === 'none' ? [] : line.components.length ? line.components
              : [{ id: crypto.randomUUID(), rate: '' }] }) }}>
          {(['', 'none', 'exclusive', 'inclusive'] as const).map(mode => <option key={mode} value={mode}>
            {t(draftTaxLabels[mode || 'choose'])}</option>)}
        </Select></FormField>
      </div>
      {line.mode === 'inclusive' || line.mode === 'exclusive' ? <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
        {line.components.map((component, componentIndex) => <div className="flex flex-wrap items-end gap-2" key={component.id}>
          <FormField className="min-w-0 flex-1" label={t('drafts.fields.rate', { number: componentIndex + 1 })}
            id={errors ? draftFieldId('lines.' + index + '.components.' + componentIndex + '.rate') : undefined}
            error={errors?.['lines.' + index + '.components.' + componentIndex + '.rate']}><Input inputMode="decimal"
            disabled={disabled} value={component.rate} onChange={event => update(index, {
              components: line.components.map((c, i) => i === componentIndex ? { ...c, rate: event.target.value } : c),
            })} /></FormField>
          {!disabled ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
            onClick={() => update(index, { components: line.components.filter((_, i) => i !== componentIndex) })}>
            {t('drafts.removeTax')}</button> : null}
        </div>)}
        {!disabled && line.mode === 'exclusive' && line.components.length < 10 ? <button type="button"
          className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
          onClick={() => update(index, { components: [...line.components, { id: crypto.randomUUID(), rate: '' }] })}>
          {t('drafts.addTax')}</button> : null}
      </div> : null}
    </Section>)}
    {!disabled && lines.length < 1000 ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      type="button" onClick={() => change([...lines, newLine()])}>{t('drafts.addLine')}</button> : null}
  </Section>
}
