import { FinanceReportChart } from './FinanceReportChart'
import type { ReportChartData } from './report-chart'
import { FinanceTable } from './FinanceTable'
import { EmptyState } from '../../shared/EmptyState'
import { Section } from '../../shared/PageBody'
import { TabBar } from '../../primitives/TabBar'
import { Icon } from '../../primitives/icons'
import { Notice, type NoticeTone } from '../../primitives/Notice'
import { Pill } from '../../primitives/Pill'
import { SkeletonBlock } from '../../primitives/Skeleton'
import { FormActions } from '../../shared/FormActions'
import { ListToolbar } from '../../shared/ListToolbar'
import { FinanceRecordRows } from './FinanceRecordRows'
import { financeNodeText, isFinanceRecord, isFinanceRecordGroup } from './finance-collections'
import { MockFields } from './MockFields'
import { financeActionTone } from './finance-structure'
import './finance-controls.css'
import { useTranslation } from 'react-i18next'
import { boundProps, mockText, visibleNode, type MockNode, type MockRuntime } from './mock-types'

export const MOCK_COMPONENTS = [
  'alert', 'badge', 'button', 'checkbox', 'divider', 'empty_state', 'grid', 'heading', 'icon', 'image',
  'input', 'list', 'nav', 'paragraph', 'progress', 'row', 'section', 'select', 'skeleton', 'split',
  'stack', 'stat', 'stepper', 'tab_bar', 'table', 'text', 'textarea', 'upload',
] as const

const FinanceActions = ({ nodes, runtime, wrap = false }: {
  nodes: MockNode[]; runtime: MockRuntime; wrap?: boolean
}) => {
  const render = (items: MockNode[]) => items.map(node => <MockNodeView key={node.id} node={node} runtime={runtime} />)
  const destructive = nodes.filter(node => financeActionTone(node) === 'danger')
  return <FormActions className="finance-form-actions" wrap={wrap} destructive={destructive.length ? render(destructive) : undefined}>
    {render([...nodes.filter(node => financeActionTone(node) === 'secondary'),
      ...nodes.filter(node => financeActionTone(node) === 'primary')])}
  </FormActions>
}

export const MockNodes = ({ nodes, runtime }: { nodes: MockNode[]; runtime: MockRuntime }) => {
  const groups: MockNode[][] = []
  for (const node of nodes.filter(item => visibleNode(item, runtime.state))) {
    const last = groups.at(-1)
    if (node.component === 'button' && last?.every(item => item.component === 'button')
      || isFinanceRecord(node) && last?.every(isFinanceRecord)) last!.push(node)
    else groups.push([node])
  }
  return <>{groups.map(items => items.every(isFinanceRecord)
    ? <FinanceRecordRows key={items[0]!.id} nodes={items} runtime={runtime}
      render={children => <MockNodes nodes={children} runtime={runtime} />} />
    : items.every(item => item.component === 'button')
    && items.some(item => ['primary', 'danger'].includes(financeActionTone(item)))
    ? <FinanceActions key={items[0]!.id} nodes={items} runtime={runtime} />
    : items.map(node => <MockNodeView key={node.id} node={node} runtime={runtime} />))}</>
}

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
    + `admin-button-${financeActionTone(node)}`
  const fieldComponents = ['checkbox', 'input', 'select', 'textarea', 'upload']
  if (fieldComponents.includes(node.component)) return <MockFields node={node} props={props} runtime={runtime} />
  switch (node.component) {
    case 'button': return <button type="button" data-finance-node={node.id} className={buttonClass} disabled={Boolean(props.disabled)}
      style={{ whiteSpace: 'normal', ...props.wrapLabel ? { height: 'auto', minHeight: 44 } : {} }}
      onClick={event => { event.stopPropagation(); press() }}>
      {runtime.labels?.[node.id] ?? (props.labelKey ? t(mockText(props.labelKey),
        props.labelValues as Record<string, unknown> ?? {}) : mockText(props.label))}</button>
    case 'heading': return Number(props.level) > 2 ? <h3 className="text-base font-semibold">{text}</h3>
      : <h2 className="text-lg font-semibold">{text}</h2>
    case 'paragraph': return <p className="whitespace-pre-wrap [overflow-wrap:anywhere] text-sm text-[color:var(--tx2)]">{text}</p>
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
        <div className="grid min-w-0 grid-cols-1 content-start gap-3">{children}</div></Section>
        : <div className={node.layout?.type === 'row' ? 'flex min-w-0 flex-wrap items-center gap-3'
          : 'grid min-w-0 grid-cols-1 content-start gap-3'}>{children}</div>
    }
    case 'row': {
      const items = node.children ?? []
      if (node.presentation?.kind === 'toolbar') {
        const search = items.find(item => item.component === 'input')!
        const searchProps = boundProps(search, runtime.state)
        return <ListToolbar className="finance-field" search={{ label: mockText(searchProps.label),
          placeholder: mockText(searchProps.help ?? searchProps.label),
          value: runtime.fields[search.id] ?? mockText(searchProps.value),
          onChange: value => runtime.field(search.id, value) }}>
          <MockNodes nodes={items.filter(item => item !== search)} runtime={runtime} /></ListToolbar>
      }
      if (items.length && items.every(item => item.component === 'stat')) return <div className="finance-metrics">{children}</div>
      if (items.length && items.every(item => item.component === 'button')
        && items.some(item => ['primary', 'danger'].includes(financeActionTone(item)))) {
        return <FinanceActions nodes={items} runtime={runtime} wrap={Boolean(props.wrapActions)} />
      }
      if (items.length && items.every(item => fieldComponents.includes(item.component))) {
        return <div className="finance-field-row">{children}</div>
      }
      return <div className="flex min-w-0 flex-wrap items-center gap-3">{children}</div>
    }
    case 'stack': return <div className="grid min-w-0 grid-cols-1 flex-1 content-start"
      style={{ gap: node.layout?.gap ?? (typeof props.gap === 'number' ? props.gap : 16) }}>{children}</div>
    case 'split': return <div className={(node.children ?? []).filter(child => visibleNode(child, runtime.state)).length > 1
      ? 'grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(220px,280px)]'
      : 'grid min-w-0 gap-6'}>{children}</div>
    case 'grid': if (node.children?.length && node.children.every(child => fieldComponents.includes(child.component))) {
      return <div className="finance-field-row">{children}</div>
    }
      if (node.presentation?.kind === 'calendar') return <div className="finance-calendar-days">
      {(node.children ?? []).filter(child => visibleNode(child, runtime.state)).map(child => child.interaction?.length
        ? <button key={child.id} type="button" className="admin-button admin-button-secondary"
          data-finance-node={child.id} onClick={() => runtime.act(child.interaction ?? [], child.id)}>
          {financeNodeText(child, runtime.state).trim()}</button>
        : <MockNodeView key={child.id} node={child} runtime={runtime} />)}
    </div>
      return <div className={Number(props.columns) > 2 ? 'grid min-w-0 gap-1'
      : Number(props.columns) > 1 ? `grid min-w-0 gap-5 md:grid-cols-2${node.presentation?.kind === 'comparison'
        ? ' items-start' : ''}` : 'grid min-w-0 gap-5'}
      style={Number(props.columns) > 2
        ? { gridTemplateColumns: `repeat(${Number(props.columns)}, minmax(0, 1fr))` } : undefined}>{children}</div>
    case 'table': return <FinanceTable node={node} props={props} runtime={runtime}
      render={items => <MockNodes nodes={items} runtime={runtime} />} />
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
    case 'empty_state': return <EmptyState
      title={props.title ? <h2>{mockText(props.title)}</h2> : undefined}
      action={node.children?.length ? children : undefined}>{text}</EmptyState>
    case 'skeleton': return <div aria-busy="true" className="grid gap-3">{Array.from({ length: Number(props.lines ?? 3) }, (_, index) =>
      <SkeletonBlock key={index} className="h-6" />)}</div>
    case 'image': return props.reportChart ? <FinanceReportChart chart={props.reportChart as ReportChartData} /> : typeof props.src === 'string' && props.src.startsWith('data:image/')
      ? <img src={props.src} alt={mockText(props.alt)} className="max-h-[600px] w-full object-contain" />
      : <figure className="grid min-h-40 place-content-center gap-2 rounded-lg border border-dashed border-[color:var(--line)] p-6">
        <figcaption className="text-center text-sm text-[color:var(--tx2)]">{mockText(props.alt)}</figcaption></figure>
    default: throw new Error(`Unimplemented Finance mock component: ${node.component}`)
  }
}
