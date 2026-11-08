import { mapFinanceScreen } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'
import { financeAuthoredScreen } from './finance-presentation-copy'

const templateHelpIds: Record<string, string> = {
  template_edit: 'paragraph_7400', template_income: 'paragraph_9751', template_transfer: 'paragraph_9805',
}
const findNode = (nodes: MockNode[], id: string): MockNode | undefined => {
  for (const node of nodes) {
    if (node.id === id) return node
    const found = findNode(node.children ?? [], id)
    if (found) return found
  }
  return undefined
}

/** One responsive financial body; the phone retains its authored contextual doorways. */
export const financeInventory = (desktop: Record<string, MockScreen>,
  mobile?: Record<string, MockScreen>): Record<string, MockScreen> => {
  const templateHelp = findNode(desktop.templates?.content ?? [], 'paragraph_7380')?.props
  return Object.fromEntries(Object.entries(desktop).map(([id, source]) => {
    const screen = financeAuthoredScreen(templateHelpIds[id] && templateHelp ? mapFinanceScreen(source,
      node => node.id === templateHelpIds[id] ? { ...node, props: { ...templateHelp } } : node) : source)
    return mobile ? [`m_${id}`, { ...screen, id: `m_${id}`, context: financeAuthoredScreen(mobile[`m_${id}`]!).context }]
      : [id, screen]
  }))
}
