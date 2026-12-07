import { FinanceInput } from './FinanceDateInput'
import { mockText, type MockNode, type MockRuntime } from './mock-types'
import { Checkbox } from '../../primitives/Checkbox'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { fieldErrorId, renderFieldError } from '../../shared/FormFieldError'
import { useTranslation } from 'react-i18next'

export const MockFields = ({ node, props, runtime }: {
  node: MockNode; props: Record<string, unknown>; runtime: MockRuntime
}) => {
  const { t } = useTranslation('finance')
  const label = (props.labelKey ? t(mockText(props.labelKey), props.labelValues as Record<string, string> ?? {})
    : mockText(props.label)) + mockText(props.labelSuffix)
  const id = `finance-${runtime.fieldIdPrefix ?? ''}${node.id}`
  const value = props.readOnly && props.value !== undefined ? mockText(props.value)
    : runtime.fields[node.id] ?? mockText(node.component === 'textarea' ? props.value : props.value ?? props.placeholder)
  const change = (next: string) => runtime.field(node.id, next)
  const invalid: Record<string, string> = { input_2403: 'scheduleInterval', input_2405: 'scheduleEnd' }
  const issue = runtime.fieldErrors?.[node.id]
  const errorKey = typeof issue === 'string' ? issue : issue?.key
  const errorField = typeof issue === 'object' ? `${runtime.fieldIdPrefix ?? ''}${issue.group}` : id
  const error = props.errorKey ? t(mockText(props.errorKey)) : errorKey
    ? t(errorKey.includes('.') ? errorKey : `validation.${errorKey}`)
    : invalid[node.id] ? t(`validation.${invalid[node.id]}`) : undefined
  const help = props.helpKey ? t(mockText(props.helpKey))
    : props.help || props.hint ? mockText(props.help ?? props.hint) : undefined
  if (node.component === 'checkbox') return <div className="finance-field min-w-0" data-finance-node={node.id}>
    <Checkbox label={label} target="touch" id={id} invalid={Boolean(error)}
    describedBy={[error ? fieldErrorId(errorField) : '', help ? `${id}-help` : ''].filter(Boolean).join(' ') || undefined}
    disabled={Boolean(props.disabled)}
    checked={runtime.fields[node.id] === undefined ? Boolean(props.checked) : value === 'true'}
    onChange={checked => { change(String(checked)); runtime.act(node.interaction ?? [], node.id) }} />
    {typeof issue !== 'object' || issue.render ? renderFieldError(errorField, error) : null}
    {help ? <div className="form-field-help text-xs text-[color:var(--tx3)]" id={`${id}-help`}>{help}</div> : null}
  </div>
  return <FormField className="finance-field min-w-0" id={id} label={label} error={error} help={help}>
    {node.component === 'select' ? <Select value={value} disabled={Boolean(props.disabled) || Boolean(props.readOnly)}
      onChange={event => change(event.target.value)}>
      {(props.options as (string | { value: string; label: string })[]).map(option => {
        const choice = typeof option === 'string' ? { value: option, label: option } : option
        const optionKey = (props.optionKeys as Record<string, string> | undefined)?.[choice.value]
        return <option key={choice.value} value={choice.value}>{optionKey ? t(optionKey) : choice.label}</option>
      })}
    </Select> : node.component === 'textarea' ? <Textarea value={value} readOnly={Boolean(props.readOnly)} disabled={Boolean(props.disabled)}
      placeholder={mockText(props.placeholder)}
      rows={Number(props.rows ?? 4)} onChange={event => change(event.target.value)} />
      : node.component === 'upload' ? <Input type="file" multiple={props.multiple !== false} accept={mockText(props.accept) || undefined}
        disabled={Boolean(props.disabled) || Boolean(props.readOnly)}
        onChange={event => {
          const files = [...event.target.files ?? []]
          if (runtime.files) runtime.files(node.id, files)
          else change(files.map(file => file.name).join(', '))
        }} />
        : <FinanceInput type={mockText(props.inputType) || 'text'} value={value} disabled={Boolean(props.disabled)}
          autoFocus={node.id === 'input_1548'}
          readOnly={['input_1532', 'input_1548'].includes(node.id) || Boolean(props.readOnly)}
          onFocus={event => { if (['input_1532', 'input_1548'].includes(node.id)) event.target.select() }}
          onChange={event => change(event.target.value)} />}
    {node.component === 'upload' && value ? <div role="status" className="grid gap-1 text-sm text-[color:var(--tx2)]">
      <p>{value}</p></div> : null}
  </FormField>
}
