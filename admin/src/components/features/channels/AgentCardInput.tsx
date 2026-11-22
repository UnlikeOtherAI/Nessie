import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { fieldErrorAria, renderFieldError } from '../../shared/FormFieldError'
import { TabBar } from '../../primitives/TabBar'
import { fieldKey, type AgentCardGraph, type CardNode, type FieldNode, type AgentCardFieldValue } from './agent-card-surface'
import { readCardBinding } from './agent-card-events'

export function AgentCardInput({ graph, node, error, onChange }: {
  graph: AgentCardGraph
  node: CardNode & FieldNode
  error?: string
  onChange: (key: string, value: AgentCardFieldValue) => void
}) {
  const fieldId = useId()
  const { t } = useTranslation('channels')
  const path = node.value['@path']
  const key = fieldKey(node)
  const value = graph.surface.createSurface.dataModel.fields[key]
  const appearance = node['@metadata']?.extensions.nessie_appearance
  const disabled = Boolean(appearance?.disabled)
  const label = <span>{node.label}{appearance?.required ? ' *' : ''}</span>
  const common = {
    ...fieldErrorAria(fieldId, error), 'data-agent-card-field': key, id: fieldId,
    'aria-required': Boolean(appearance?.required), disabled,
    onClick: (event: { stopPropagation(): void }) => event.stopPropagation(),
  }
  const change = (raw: unknown) => {
    const next = readCardBinding(graph, node.id, path, raw)
    if (next !== undefined) onChange(key, next)
  }
  let control: ReactNode
  switch (node.component) {
    case 'ChoicePicker': {
      const selected = Array.isArray(value) ? value[0] ?? '' : ''
      if (node.options.length > 1 && node.options.length <= 4 && node.options.every(option => option.label.length <= 18)
        && node.options.some(option => option.value === selected)) {
        return <div className="agent-card-input-field">
          {label}
          <div {...fieldErrorAria(fieldId, error)} data-agent-card-field={key} tabIndex={-1}
            onClick={event => event.stopPropagation()}>
            <TabBar<string> ariaLabel={node.label} items={node.options.map(option => ({ ...option, disabled }))}
              onChange={next => change([next])} role="radiogroup" size="sm" value={selected} />
          </div>
          {renderFieldError(fieldId, error)}
        </div>
      }
      control = <select {...common} className="agent-card-control admin-select" value={selected}
        onChange={event => change(event.target.value ? [event.target.value] : [])}>
        <option value="">{t('child.agentCard.choose')}</option>
        {node.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      break
    }
    case 'CheckBox':
      control = <input {...common} checked={value === true} type="checkbox" onChange={event => change(event.target.checked)} />
      break
    case 'DateTimeInput':
      control = <input {...common} className="agent-card-control" type="date"
        onChange={event => change(event.target.value)} value={String(value ?? '')} />
      break
    case 'TextField':
      control = node.variant === 'longText'
        ? <textarea {...common} className="agent-card-control agent-card-textarea" maxLength={appearance?.maxLength ?? 500}
            onChange={event => change(event.target.value)} placeholder={node.placeholder} rows={3} value={String(value ?? '')} />
        : <input {...common} className="agent-card-control" type={node.variant === 'number' ? 'number' : 'text'}
            maxLength={node.variant === 'number' ? undefined : appearance?.maxLength ?? 500}
            onChange={event => change(event.target.value)} placeholder={node.placeholder} value={String(value ?? '')} />
      break
  }
  return <label htmlFor={fieldId} className={node.component === 'CheckBox'
    ? 'agent-card-input-field agent-card-checkbox-field' : 'agent-card-input-field'}>
    {label}{control}{renderFieldError(fieldId, error)}
  </label>
}
