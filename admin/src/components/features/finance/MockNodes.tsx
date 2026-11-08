import { FinanceReportChart } from './FinanceReportChart'
import type { ReportChartData } from './report-chart'
import { DataTable } from '../../shared/DataTable'
import { KeyValueList } from '../../shared/KeyValueList'
import { Section } from '../../shared/PageBody'
import { TabBar } from '../../primitives/TabBar'
import { Icon } from '../../primitives/icons'
import { Notice, type NoticeTone } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { FormActions } from '../../shared/FormActions'
import { FinanceRecordRows } from './FinanceRecordRows'
import { isFinanceRecordGroup } from './finance-collections'
import { MockFields } from './MockFields'
import { useTranslation } from 'react-i18next'
import { boundProps, mockText, visibleNode, type MockNode, type MockRuntime } from './mock-types'

export const MOCK_COMPONENTS = [
  'alert', 'badge', 'button', 'checkbox', 'divider', 'empty_state', 'grid', 'heading', 'icon', 'image',
  'input', 'list', 'nav', 'paragraph', 'progress', 'row', 'section', 'select', 'skeleton', 'split',
  'stack', 'stat', 'stepper', 'tab_bar', 'table', 'text', 'textarea', 'upload',
] as const

export const MockNodes = ({ nodes, runtime }: { nodes: MockNode[]; runtime: MockRuntime }) => <>
  {nodes.map(node => <MockNodeView key={node.id} node={node} runtime={runtime} />)}
</>

const MockNodeView = ({ node, runtime }: { node: MockNode; runtime: MockRuntime }) => {
  const { t } = useTranslation('finance')
  if (!visibleNode(node, runtime.state)) return null
  const props = boundProps(node, runtime.state)
  const text = props.textKey ? t(mockText(props.textKey), props.textValues as Record<string, unknown> ?? {})
    : mockText(props.text)
  const children = <MockNodes nodes={node.children ?? []} runtime={runtime} />
  const actions = node.interaction ?? []
  const press = () => runtime.act(actions, node.id)
  const interactive = actions.length > 0
  const buttonClass = 'admin-button min-h-11 w-fit max-w-full justify-self-start '
    + (props.wrapLabel ? 'shrink-0 ' : '')
    + (runtime.compactControls ? 'px-2 ' : '')
    + (props.variant === 'primary' ? 'admin-button-primary'
      : props.variant === 'danger' ? 'admin-button-danger' : 'admin-button-secondary')
  const fieldComponents = ['checkbox', 'input', 'select', 'textarea', 'upload']
  if (fieldComponents.includes(node.component)) return <MockFields node={node} props={props} runtime={runtime} />
  switch (node.component) {
    case 'button': return <button type="button" data-finance-node={node.id} className={buttonClass}
      style={{ whiteSpace: 'normal', ...props.wrapLabel ? { height: 'auto', minHeight: 44 } : {} }}
      onClick={event => { event.stopPropagation(); press() }}>
      {runtime.labels?.[node.id] ?? (props.labelKey ? t(mockText(props.labelKey)) : mockText(props.label))}</button>
    case 'heading': return Number(props.level) > 2 ? <h3 className="text-base font-semibold">{text}</h3>
      : <h2 className="text-lg font-semibold">{text}</h2>
    case 'paragraph': return <p className="whitespace-pre-wrap break-words text-sm text-[color:var(--tx2)]">{text}</p>
    case 'text': return <span className={props.variant === 'meta' ? 'text-sm text-[color:var(--tx2)]' : 'text-sm'}>{text}</span>
    case 'divider': return <hr className="border-[color:var(--line)]" />
    case 'icon': return <Icon name={props.name === 'chevron-right' ? 'chevronRight'
      : props.name === 'receipt' ? 'fileText' : 'credits'} />
    case 'badge': return <Pill tone="outline" className="w-fit">{text}</Pill>
    case 'alert': {
      const tones: Record<string, NoticeTone> = { error: 'danger', warning: 'warning', success: 'success', info: 'info' }
      const tone = tones[mockText(props.variant)] ?? 'neutral'
      return <Notice tone={tone} role={tone === 'danger' ? 'alert' : tone === 'success' ? 'status' : undefined}>
        {text}</Notice>
    }
    case 'stat': {
      const content = <><span className="text-sm text-[color:var(--tx2)]">{mockText(props.label)}</span>
        <span className="whitespace-nowrap text-xl font-semibold tabular-nums">{mockText(props.value)}</span></>
      const className = 'grid min-h-20 flex-1 gap-2 rounded-lg border border-[color:var(--line)] p-4 text-left'
      return interactive ? <button type="button" onClick={press} className={className}>{content}</button>
        : <div className={className}>{content}</div>
    }
    case 'section': {
      if (interactive || node.layout?.separators === 'between' && isFinanceRecordGroup(node, runtime.state)) {
        return <FinanceRecordRows
        nodes={interactive ? [node] : node.children ?? []} runtime={runtime}
        render={items => <MockNodes nodes={items} runtime={runtime} />} />
      }
      return props.title ? <Section title={mockText(props.title)}>
        <div className="grid min-w-0 content-start gap-3">{children}</div></Section>
        : <div className={node.layout?.type === 'row' ? 'flex min-w-0 flex-wrap items-center gap-3'
          : 'grid min-w-0 content-start gap-3'}>{children}</div>
    }
    case 'row': {
      const items = node.children ?? []
      if (items.length && items.every(item => item.component === 'button')
        && items.some(item => item.props?.variant === 'primary')) return <FormActions wrap={Boolean(props.wrapActions)}
          className={props.wrapActions ? undefined : 'flex-wrap'}>
        <MockNodes nodes={[...items.filter(item => item.props?.variant !== 'primary'),
          ...items.filter(item => item.props?.variant === 'primary')]} runtime={runtime} />
      </FormActions>
      if (items.length && items.every(item => fieldComponents.includes(item.component))) {
        return <div className="grid min-w-0 grid-cols-1 items-start gap-4 sm:grid-cols-2">{children}</div>
      }
      return <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
    }
    case 'stack': return <div className="grid min-w-0 flex-1 content-start gap-4">{children}</div>
    case 'split': return <div className={(node.children ?? []).filter(child => visibleNode(child, runtime.state)).length > 1
      ? 'grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(220px,280px)]'
      : 'grid min-w-0 gap-6'}>{children}</div>
    case 'grid': return <div className={Number(props.columns) > 2 ? 'grid min-w-0 gap-1'
      : Number(props.columns) > 1 ? 'grid min-w-0 gap-5 md:grid-cols-2' : 'grid min-w-0 gap-5'}
      style={Number(props.columns) > 2
        ? { gridTemplateColumns: `repeat(${Number(props.columns)}, minmax(0, 1fr))` } : undefined}>{children}</div>
    case 'table': {
      const columns = (props.columns as { key: string; label: string; labelKey?: string }[])
        .map(column => ({ ...column, label: column.labelKey ? t(column.labelKey) : column.label }))
      const rows = props.rows as Record<string, unknown>[]
      if (props.presentation === 'facts'
        || ['table_2413', 'table_2414', 'table_1154', 'table_4064', 'table_1925'].includes(node.id)) {
        return <KeyValueList items={rows.map(row => ({ label: row.labelKey
          ? t(mockText(row.labelKey)) : mockText(row[columns[0]!.key]),
          value: <span className={props.preserveWhitespace ? 'whitespace-pre-wrap [overflow-wrap:anywhere]'
            : '[overflow-wrap:anywhere]'}>{mockText(row[columns[1]!.key])}</span> }))} />
      }
      const numeric = (key: string) => rows.length > 0 && rows.every(row =>
        typeof row[key] === 'number' || /^[+−-]?[£€$]?\d[\d,.]*(?:\s(?:GBP|EUR|KWD|JPY|CZK|USD|%))?$/.test(mockText(row[key])))
      return <DataTable<Record<string, unknown>> label={columns.map(column => column.label).join(' · ')} expandable={false}
        layout={columns.length === 7 ? 'fixed' : 'auto'} minWidth={columns.length >= 6 ? '720px' : undefined}
        stackBelowSm={columns.length > 2 && columns.length < 6}
        columns={columns.map(column => ({ key: column.key, header: column.label,
          align: numeric(column.key) ? 'right' : 'left',
          render: row => mockText(row[column.key]) }))}
        rows={rows} rowKey={row => `${node.id}-${rows.indexOf(row)}`} />
    }
    case 'tab_bar': {
      const tabs = props.tabs as { label: string; route: string; active?: boolean }[]
      return <TabBar ariaLabel={tabs.map(tab => tab.label).join(' · ')}
        value={tabs.find(tab => tab.active)?.route ?? tabs[0]!.route}
        items={tabs.map(tab => ({ value: tab.route, label: tab.label, testId: `${node.id}-${tab.route}` }))}
        onChange={runtime.navigate} />
    }
    case 'nav': {
      const items = props.items as { label?: string; group?: string; route?: string; active?: boolean }[]
      return <nav className="grid min-w-0 gap-2">{items.map((item, index) => item.route
        ? <button key={index} type="button" data-finance-route-target={item.route}
          className={`${buttonClass} text-left`} aria-current={item.active ? 'page' : undefined}
          onClick={() => runtime.navigate(item.route!)}>{item.label}</button>
        : <p key={index} className="font-semibold">{item.label ?? item.group}</p>)}</nav>
    }
    case 'list': return <ol className="grid gap-4">{(props.items as { title: string; text: string }[]).map((item, index) =>
      <li key={index}><p className="font-medium">{item.title}</p><p className="text-sm text-[color:var(--tx2)]">{item.text}</p></li>)}</ol>
    case 'stepper': return <ol className="flex flex-wrap gap-3">{(props.steps as string[]).map((step, index) =>
      <li key={step} aria-current={index + 1 === Number(props.current) ? 'step' : undefined}>
        <span className={index + 1 === Number(props.current) ? 'font-semibold' : 'text-[color:var(--tx2)]'}>{index + 1}. {step}</span>
      </li>)}</ol>
    case 'progress': return <label className="grid gap-2 text-sm">{mockText(props.label)}
      <progress className="w-full" max={100} value={props.indeterminate ? undefined : Number(props.value)} /></label>
    case 'empty_state': return <div className="grid gap-3 py-8 text-center">
      <h2 className="text-lg font-semibold">{mockText(props.title)}</h2><p>{text}</p>{children}</div>
    case 'skeleton': return <div aria-busy="true" className="grid gap-3">{Array.from({ length: Number(props.lines ?? 3) }, (_, index) =>
      <SkeletonBlock key={index} className="h-6" />)}</div>
    case 'image': return props.reportChart ? <FinanceReportChart chart={props.reportChart as ReportChartData} /> : typeof props.src === 'string' && props.src.startsWith('data:image/')
      ? <img src={props.src} alt={mockText(props.alt)} className="max-h-[600px] w-full object-contain" />
      : <figure className="grid min-h-40 place-content-center gap-2 rounded-lg border border-dashed border-[color:var(--line)] p-6">
        <figcaption className="text-center text-sm text-[color:var(--tx2)]">{mockText(props.alt)}</figcaption></figure>
    default: throw new Error(`Unimplemented Finance mock component: ${node.component}`)
  }
}
