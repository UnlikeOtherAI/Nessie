import { visibleNode, type MockNode, type MockState } from './mock-types'

export const findFinanceTaskDismiss = (nodes: MockNode[], state: MockState): MockNode | undefined => {
  for (const node of nodes) {
    if (!visibleNode(node, state)) continue
    if (node.component === 'button' && node.taskDismiss) return node
    const nested = findFinanceTaskDismiss(node.children ?? [], state)
    if (nested) return nested
  }
  return undefined
}

export const findFinanceTaskControl = (nodes: MockNode[], id?: string): MockNode | undefined => {
  if (!id) return undefined
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findFinanceTaskControl(node.children ?? [], id)
    if (found) return found
  }
  return undefined
}

/** Lift the authored closing action group into Dialog's fixed footer, retaining IDs, conditions and callbacks. */
export const financeTaskContent = (nodes: MockNode[], state: MockState, dismissId?: string) => {
  const actions: MockNode[] = []
  const visit = (items: MockNode[]): MockNode[] => items.flatMap(node => {
    if (!visibleNode(node, state)) return []
    if (node.component === 'button') {
      if (node.id !== dismissId) actions.push(node)
      return []
    }
    return [{ ...node, ...(node.children ? { children: visit(node.children) } : {}) }]
  })
  const body = visit(nodes)
  return { nodes: body, actions: [...actions.filter(node => node.props?.variant !== 'primary'),
    ...actions.filter(node => node.props?.variant === 'primary')] }
}
