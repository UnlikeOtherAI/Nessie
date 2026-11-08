import type { MockNode, MockScreen } from './mock-types'
import { financePresentationValue } from './finance-presentation-copy'

/** Adapt authored chrome to Nessie's page help without changing the source inventory. */
export const financePresentation = (screen: MockScreen) => {
  const panes: MockNode[] = []
  const removePanes = (nodes: MockNode[]): MockNode[] => nodes.flatMap((node, index) => {
    // Availability is an explanation, not a second permission-control surface.
    if (['alert_2447', 'button_2449', 'button_2450'].includes(node.id)) return []
    if (node.component === 'divider' && nodes[index + 1]?.props?.title === 'Prototype only: show another state') return []
    // These exact template sections are reviewer controls, not financial actions.
    if (node.props?.title === 'Prototype only: show another state'
      || node.props?.text === 'Clickable wireframes · fictional data · no live financial actions. Review the design before production implementation.') return []
    if (node.pane?.side === 'right') { panes.push(node); return [] }
    return [{ ...node, props: financePresentationValue(node.props) as MockNode['props'],
      ...(node.children ? { children: removePanes(node.children) } : {}) }]
  })
  const content = removePanes(screen.content)
  const source = panes[0]?.children ?? screen.overlays.find(overlay => overlay.id === 'page_help')?.content ?? []
  // These are reserved template headings, not interpretation of user content.
  const start = source.findIndex(node => node.component === 'heading' && node.props?.text === 'Help')
  const end = source.findIndex(node => node.component === 'heading' && node.props?.text === 'Chat about this page')
  const keys = new Set(panes.map(node => node.pane?.state?.collapsedKey))
  const help = start < 0 ? [] : source.slice(start + 1, end < 0 ? undefined : end)
    .filter(node => node.component !== 'divider')
    .filter(node => !node.interaction?.some(action => action.type === 'close_overlay' && action.targetOverlay === 'page_help'
      || action.type === 'set_state' && keys.has(action.stateKey) && action.value === true))
  const helpControlIds = new Set<string>()
  const visit = (nodes: MockNode[]) => {
    for (const node of nodes) {
      if (node.interaction?.some(action => action.targetOverlay === 'page_help'
        || action.type === 'toggle' && keys.has(action.stateKey))) helpControlIds.add(node.id)
      visit(node.children ?? [])
    }
  }
  visit(content)
  return { content, help: help.map(node => ({ ...node,
    props: financePresentationValue(node.props) as MockNode['props'] })), helpControlIds }
}
