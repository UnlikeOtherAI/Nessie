import { financeButton, mapFinanceScreen, replaceFinanceBody } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

export const agentText = (id: string, key: string, values?: Record<string, unknown>): MockNode => ({
  id, component: 'paragraph', props: { textKey: `agentTasks.${key}`, textValues: values },
})
export const agentButton = (id: string, key: string, route: string, primary = false): MockNode => ({
  ...financeButton(id, '', route), props: { labelKey: `agentTasks.${key}`, variant: primary ? 'primary' : 'secondary' },
})
export const agentFacts = (id: string, values: [string, string][]): MockNode => ({ id, component: 'table',
  presentation: { kind: 'facts', label: 'label', value: 'value' },
  props: { preserveWhitespace: true,
    columns: [{ key: 'label', label: 'Field' }, { key: 'value', label: 'Value' }],
    rows: values.map(([key, value]) => ({ labelKey: `agentTasks.${key}`, value })) },
})
export const agentTable = (id: string, columns: string[], rows: (string | MockNode[])[][],
  numeric: string[] = [], nodeColumns: string[] = []): MockNode => ({
  id, component: 'table', presentation: { kind: 'table', stack: true,
    numericColumns: columns.flatMap((key, index) => numeric.includes(key) ? [`c${index}`] : []) },
  props: { columns: columns.map((key, index) => ({ key: `c${index}`, labelKey: `agentTasks.${key}`, label: key,
    ...nodeColumns.includes(key) ? { nodes: true } : {} })),
    rows: rows.map(row => Object.fromEntries(row.map((value, index) => [`c${index}`, value]))) },
})
export const agentBack = (screen: MockScreen, route: string): MockScreen => mapFinanceScreen(screen,
  node => node.props?.label === 'Back' ? { ...node, interaction: [{ type: 'navigation', targetRoute: route }] } : node)
export const agentTitle = (screen: MockScreen, key: string, values?: Record<string, unknown>): MockScreen =>
  mapFinanceScreen(screen,
  node => node.component === 'heading' && node.props?.level === 1
    ? { ...node, props: { ...node.props, textKey: `agentTasks.${key}`, textValues: values } } : node)

/** Author action groups for the existing shared Row/FormActions renderer. */
export const agentBody = (source: MockScreen, body: MockNode[]): MockScreen => {
  const grouped: MockNode[] = []
  for (const node of body) {
    const last = grouped.at(-1)
    const button = { ...node, props: { ...node.props, wrapLabel: true } }
    if (node.component === 'button' && last?.id.startsWith('agent-actions-')) last.children!.push(button)
    else if (node.component === 'button') grouped.push({ id: `agent-actions-${node.id}`, component: 'row',
      props: { wrapActions: true }, children: [button] })
    else grouped.push(node)
  }
  return replaceFinanceBody(source, grouped)
}
