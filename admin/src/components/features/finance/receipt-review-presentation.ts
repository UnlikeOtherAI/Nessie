import { mapFinanceScreen } from './finance-records'
import type { MockNode, MockScreen } from './mock-types'

const find = (nodes: MockNode[], id: string): MockNode | undefined => {
  for (const node of nodes) {
    if (node.id === id) return node
    const child = find(node.children ?? [], id)
    if (child) return child
  }
  return undefined
}

/** Receipt-family composition only. Record values, commands and draft ownership stay in their projections. */
export const presentReceiptReview = (screen: MockScreen, id: string): MockScreen => {
  if (id === 'receipt_review') return mapFinanceScreen(screen, node => node.id === 'grid_2321'
    ? { ...node, presentation: { kind: 'comparison' } } : node)
  if (['receipt_edit_ready', 'linked_receipt_edit', 'unsaved_receipt'].includes(id)) {
    return mapFinanceScreen(screen, node => ['button_389', 'button_443'].includes(node.id)
      ? { ...node, props: { ...node.props, variant: 'danger' } } : node)
  }
  if (id === 'receipt_empty') {
    const actions = find(screen.content, 'row_226')
    const withoutActions = mapFinanceScreen(screen, node => node.id === 'row_226' ? null : node)
    return mapFinanceScreen(withoutActions, node => node.id === 'empty_state_223'
      ? { ...node, presentation: { kind: 'empty' }, children: actions ? [actions] : [] } : node)
  }
  if (id !== 'review_queue') return screen
  const controls = { office: find(screen.content, 'button_4170'), eurotrain: find(screen.content, 'button_4171') }
  // Move the existing controls into their stable record rows. A resolved/removed row has no review action.
  const withoutControls = mapFinanceScreen(screen, node => ['button_4170', 'button_4171'].includes(node.id) ? null : node)
  return mapFinanceScreen(withoutControls, node => {
    const receiptId = node.id === 'receipt-open:office' ? 'office'
      : node.id === 'receipt-open:eurotrain' ? 'eurotrain' : undefined
    const control = receiptId && controls[receiptId]
    if (!control) return node
    return { ...node, children: node.children?.map(child => child.component !== 'stack' ? child : {
      ...child, children: [...child.children ?? [], { id: `${control.id}-row`, component: 'row', children: [{
        ...control, interaction: control.interaction?.map(action => action.type !== 'navigation' ? action : {
          ...action, targetRoute: `${action.targetRoute}?receipt=${receiptId}`,
        }),
      }] }],
    }) }
  })
}
