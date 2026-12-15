import { useTranslation } from 'react-i18next'
import { draftLines, draftLinesPresentation } from '../../../../facades/finance-drafts/editor-presentation'
import { newLine, type DraftBuffer, type DraftLineBuffer } from '../../../../facades/finance-drafts/model'
import { Section } from '../../../shared/PageBody'
import { FinanceFieldControl } from '../FinanceFieldControl'

export const DraftLines = ({ buffer, disabled, change, errors, fieldId }: {
  buffer: DraftBuffer; disabled: boolean; change: (lines: DraftLineBuffer[]) => void
  errors?: Record<string, string>; fieldId?: (path: string) => string
}) => {
  const { t } = useTranslation('finance')
  const model = draftLinesPresentation({ buffer, disabled, errors }, t)
  const lines = draftLines(buffer)
  const update = (index: number, patch: Partial<DraftLineBuffer>) =>
    change(lines.map((line, i) => i === index ? { ...line, ...patch } : line))

  return <Section title={model.title} description={model.description}>
    {model.rows.map(row => {
      const line = lines[row.index]
      if (!line) return null
      const id = (path: string) => fieldId?.('lines.' + row.index + '.' + path)
      return <Section key={row.id} title={row.title}
        actions={row.remove ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
          onClick={() => change(lines.filter((_, index) => index !== row.index))}>
          {row.remove.label}</button> : undefined}>
        <div className="grid min-w-0 max-w-3xl gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
          {row.fields.map(field => <FinanceFieldControl key={field.id} field={field}
            className={field.id === 'description' ? 'col-span-full' : undefined}
            id={id(field.id)} change={(key, value) => update(row.index, { [key]: value })} />)}
          <FinanceFieldControl field={row.mode} id={id(row.mode.id)} change={(_, value) => {
            const mode = value as DraftLineBuffer['mode']
            update(row.index, { mode, components: mode === 'none' ? [] : line.components.length ? line.components
              : [{ id: crypto.randomUUID(), rate: '' }] })
          }} />
        </div>
        {row.tax ? <div className="grid min-w-0 gap-3 [overflow-wrap:anywhere]">
          {row.tax.components.map(component => <div className="flex flex-wrap items-end gap-2" key={component.id}>
            <FinanceFieldControl field={component.field} id={id(component.field.id)} className="w-full min-w-0 max-w-44"
              change={(_, rate) => update(row.index, {
                components: line.components.map((item, i) => i === component.index ? { ...item, rate } : item),
              })} />
            {component.remove ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11" type="button"
              onClick={() => update(row.index, {
                components: line.components.filter((_, i) => i !== component.index),
              })}>
              {component.remove.label}</button> : null}
          </div>)}
          {row.tax.add ? <button type="button" className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
            onClick={() => update(row.index, { components: [...line.components, { id: crypto.randomUUID(), rate: '' }] })}>
            {row.tax.add.label}</button> : null}
        </div> : null}
      </Section>
    })}
    {model.add ? <button className="admin-button admin-button-secondary admin-button-wrap min-h-11 justify-self-start"
      type="button" onClick={() => change([...lines, newLine()])}>{model.add.label}</button> : null}
  </Section>
}
