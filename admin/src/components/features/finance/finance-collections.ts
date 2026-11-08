import { boundProps, visibleNode, type MockNode, type MockScreen, type MockState } from './mock-types'

export const isFinanceRecord = (node: MockNode): boolean => node.component === 'section'
  && Boolean(node.interaction?.some(action => action.type === 'navigation'))
/** Keep authored title/detail/value lanes; a disclosure icon is decoration, never another value. */
export const financeRecordParts = (node: MockNode, state: MockState) => {
  const children = node.children?.filter(child => visibleNode(child, state)) ?? []
  const label = children.find(child => child.component === 'stack')
  const title = label?.children?.filter(child => visibleNode(child, state)) ?? children.filter(child => child.component === 'text')
  return { node, title: title.slice(0, 1), detail: label ? title.slice(1) : [],
    selection: children.filter(child => child.component === 'checkbox'),
    value: children.filter(child => child !== label && !['icon', 'checkbox'].includes(child.component)
      && (label || child !== title[0])) }
}
export const financeNodeText = (node: MockNode, state: MockState): string =>
  [boundProps(node, state).text ?? '', ...node.children?.map(child => financeNodeText(child, state)) ?? []].join(' ')

export const isFinanceRecordGroup = (node: MockNode, state: MockState): boolean => {
  const children = node.children?.filter(child => visibleNode(child, state)) ?? []
  return children.length > 0 && children.every(child => isFinanceRecord(child)
    || ['stack', 'section'].includes(child.component) && isFinanceRecordGroup(child, state))
}

export const financeRecordNodes = (screen: MockScreen, state: MockState): MockNode[] => {
  const records: MockNode[] = []
  const walk = (nodes: MockNode[]) => {
    for (const node of nodes) {
      if (node.pane || !visibleNode(node, state)) continue
      if (isFinanceRecord(node)) records.push(node)
      else walk(node.children ?? [])
    }
  }
  walk(screen.content)
  return records
}

/** Replace once; projected replacement rows must not be visited again. */
export const replaceFinanceRecords = (screen: MockScreen, rows: MockNode[], unconditional = false): MockScreen => {
  let inserted = false
  const walk = (nodes: MockNode[]): MockNode[] => nodes.flatMap(node => {
    if (node.pane) return [node]
    if (node.component === 'section' && node.children?.some(isFinanceRecord) || isFinanceRecord(node)) {
      if (inserted) return []
      inserted = true
      return [{ ...node, interaction: undefined, component: 'section', props: {},
        ...unconditional ? { visibility: undefined } : {},
        layout: { type: 'stack', gap: 0, separators: 'between' }, children: rows }]
    }
    const before = inserted
    const children = node.children ? walk(node.children) : undefined
    return [{ ...node, ...children ? { children } : {},
      ...unconditional && !before && inserted ? { visibility: undefined } : {} }]
  })
  return { ...screen, content: walk(screen.content) }
}
