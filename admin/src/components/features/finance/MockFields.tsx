import { mockText, type MockNode, type MockRuntime } from './mock-types'
import { Checkbox } from '../../primitives/Checkbox'
import { FormField } from '../../shared/FormField'
import { Input, Select, Textarea } from '../../shared/FormControls'
import { useTranslation } from 'react-i18next'

export const MockFields = ({ node, props, runtime }: {
  node: MockNode; props: Record<string, unknown>; runtime: MockRuntime
}) => {
  const { t } = useTranslation('finance')
  const label = props.labelKey ? t(mockText(props.labelKey)) : mockText(props.label)
  const id = `finance-${node.id}`
  const value = props.readOnly && props.value !== undefined ? mockText(props.value)
    : runtime.fields[node.id] ?? mockText(node.component === 'textarea' ? props.value : props.value ?? props.placeholder)
  const change = (next: string) => runtime.field(node.id, next)
  const invalid: Record<string, string> = { input_2403: 'scheduleInterval', input_2405: 'scheduleEnd' }
  if (node.component === 'checkbox') return <Checkbox label={label} target="touch"
    disabled={Boolean(props.disabled)}
    checked={runtime.fields[node.id] === undefined ? Boolean(props.checked) : value === 'true'}
    onChange={checked => { change(String(checked)); runtime.act(node.interaction ?? [], node.id) }} />
  return <FormField className="min-w-0" id={id} label={label}
    error={props.errorKey ? t(mockText(props.errorKey))
      : runtime.fieldErrors?.[node.id] ? t(`validation.${runtime.fieldErrors[node.id]}`)
      : invalid[node.id] ? t(`validation.${invalid[node.id]}`) : undefined}
    help={props.helpKey ? t(mockText(props.helpKey))
      : props.help || props.hint ? mockText(props.help ?? props.hint) : undefined}>
    {node.component === 'select' ? <Select value={value}
      onChange={event => change(event.target.value)}>
      {(props.options as unknown[]).map(option => <option key={mockText(option)} value={mockText(option)}>
        {(props.optionKeys as Record<string, string> | undefined)?.[mockText(option)]
          ? t((props.optionKeys as Record<string, string>)[mockText(option)]!) : mockText(option)}</option>)}
    </Select> : node.component === 'textarea' ? <Textarea value={value}
      placeholder={mockText(props.placeholder)}
      rows={Number(props.rows ?? 4)} onChange={event => change(event.target.value)} />
      : node.component === 'upload' ? <Input type="file" multiple={props.multiple !== false} accept={mockText(props.accept) || undefined}
        onChange={event => {
          const files = [...event.target.files ?? []]
          if (runtime.files) runtime.files(node.id, files)
          else change(files.map(file => file.name).join(', '))
        }} />
        : <Input type={mockText(props.inputType) || 'text'} value={value}
          autoFocus={node.id === 'input_1548'}
          readOnly={['input_1532', 'input_1548'].includes(node.id) || Boolean(props.readOnly)}
          onFocus={event => { if (['input_1532', 'input_1548'].includes(node.id)) event.target.select() }}
          onChange={event => change(event.target.value)} />}
    {node.component === 'upload' && value ? <div role="status" className="grid gap-1 text-sm text-[color:var(--tx2)]">
      <p>{value}</p></div> : null}
  </FormField>
}
