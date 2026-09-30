import type { ClientJsonFormNode } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { FormField } from '../../../shared/FormField'
import { Input, Select } from '../../../shared/FormControls'

export const CrmJsonInputs = ({ node, value, onChange, disabled = false }: {
  node: ClientJsonFormNode; value: unknown; onChange: (value: unknown) => void; disabled?: boolean
}) => {
  const { t } = useTranslation('commsCrm')
  if (node.type === 'object') {
    const current = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    return <div className="grid gap-3">
      {Object.entries(node.properties ?? {}).map(([key, shape]) => <FormField help={shape.description}
        key={key} label={shape.title ?? key} required={node.required?.includes(key)}>
        <CrmJsonInputs disabled={disabled} node={shape} value={current[key]}
          onChange={(next) => { const changed = { ...current, [key]: next }
            if (next === undefined) delete changed[key]
            onChange(changed) }} />
      </FormField>)}
    </div>
  }
  if (node.type === 'array') {
    const current = Array.isArray(value) ? value : []
    return <div className="grid gap-3">
      {current.map((item, index) => <div className="grid gap-2" key={index}>
        <CrmJsonInputs disabled={disabled} node={node.items!} value={item}
          onChange={(next) => onChange(current.map((entry, position) => position === index ? next : entry))} />
        <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
          onClick={() => onChange(current.filter((_, position) => position !== index))} type="button">
          {t('fields.removeValue', { number: index + 1 })}
        </button>
      </div>)}
      <button className="admin-button admin-button-secondary justify-self-start"
        disabled={disabled || current.length >= (node.maxItems ?? 50)}
        onClick={() => onChange([...current, node.items?.type === 'object' ? {} : node.items?.type === 'array' ? []
          : node.items?.type === 'boolean' ? false : node.items?.type === 'number' || node.items?.type === 'integer' ? 0
            : ''])} type="button">{t('fields.addValue')}</button>
    </div>
  }
  if (node.choices || node.type === 'boolean') {
    const choices = node.choices ?? [true, false]
    const index = choices.findIndex((item) => Object.is(item, value))
    return <Select disabled={disabled} value={index < 0 ? '' : String(index)}
      onChange={(event) => onChange(event.target.value === '' ? undefined : choices[Number(event.target.value)])}>
      <option value="">{t('fields.emptyValue')}</option>
      {choices.map((choice, position) => <option key={position} value={position}>
        {choice === null ? t('profiles.nullValue') : typeof choice === 'boolean'
          ? t(choice ? 'fields.yes' : 'fields.no') : String(choice)}
      </option>)}
    </Select>
  }
  return <div className="grid gap-2"><Input disabled={disabled} min={node.minimum} max={node.maximum}
    minLength={node.minLength} maxLength={node.maxLength ?? 4000} step={node.type === 'integer' ? 1 : 'any'}
    type={node.type === 'number' || node.type === 'integer' ? 'number' : node.format === 'date' ? 'date'
      : node.format === 'email' ? 'email' : node.format === 'uri' ? 'url' : 'text'}
    value={value === null || value === undefined ? '' : String(value)}
    onChange={(event) => onChange(event.target.value === '' ? undefined
      : node.type === 'number' || node.type === 'integer' ? Number(event.target.value) : event.target.value)} />
    {node.nullable ? <button className="admin-button admin-button-secondary justify-self-start" disabled={disabled}
      onClick={() => onChange(null)} type="button">{t('profiles.setNull')}</button> : null}
  </div>
}
