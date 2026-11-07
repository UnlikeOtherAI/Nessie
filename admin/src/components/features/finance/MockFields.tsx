import { mockText, type MockNode, type MockRuntime } from './mock-types'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../../primitives/Checkbox'

export const MockFields = ({ node, props, runtime }: {
  node: MockNode; props: Record<string, unknown>; runtime: MockRuntime
}) => {
  const { t } = useTranslation('finance')
  const label = mockText(props.label)
  const id = `finance-${node.id}`
  const value = runtime.fields[node.id] ?? mockText(node.component === 'textarea' ? props.value : props.value ?? props.placeholder)
  const change = (next: string) => runtime.field(node.id, next)
  const classes = 'min-h-11 w-full rounded-lg border border-[color:var(--line)] bg-[color:var(--main)] px-3 py-2'
  if (node.component === 'checkbox') return <Checkbox label={label} target="touch"
    checked={runtime.fields[node.id] === undefined ? Boolean(props.checked) : value === 'true'}
    onChange={checked => { change(String(checked)); runtime.act(node.interaction ?? [], node.id) }} />
  return <div className="grid min-w-0 gap-1.5">
    <label htmlFor={id} className="text-sm font-medium">{label}</label>
    {node.component === 'select' ? <select id={id} className={classes} value={value}
      onChange={event => change(event.target.value)}>
      {(props.options as unknown[]).map(option => <option key={mockText(option)}>{mockText(option)}</option>)}
    </select> : node.component === 'textarea' ? <textarea id={id} className={classes} value={value}
      placeholder={mockText(props.placeholder)}
      rows={Number(props.rows ?? 4)} onChange={event => change(event.target.value)} />
      : node.component === 'upload' ? <input id={id} className={classes} type="file" multiple
        onChange={event => { change([...event.target.files ?? []].map(file => file.name).join(', ')) }} />
        : <input id={id} className={classes} type={mockText(props.inputType) || 'text'} value={value}
          onChange={event => change(event.target.value)} />}
    {props.help || props.hint ? <p className="text-sm text-[color:var(--tx2)]">{mockText(props.help ?? props.hint)}</p> : null}
    {node.component === 'upload' && value ? <div role="status" className="grid gap-1 text-sm text-[color:var(--tx2)]">
      <p>{value}</p><p>{t('uploadNotice')}</p></div> : null}
  </div>
}
