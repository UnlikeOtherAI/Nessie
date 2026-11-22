import type { BasicChatNode, BasicChatSurface, IntegrationUiCard } from '@nessie/schemas'
import { BASIC_CATALOG_ID, integrationActionHref } from '@nessie/schemas'

// Buttons are composed locally from reviewed integration link actions.
// The external wire parser accepts display components only.
type LinkButton = {
  id: string
  component: 'Button'
  child: string
  variant: 'primary' | 'default'
  action: { functionCall: { '@call': 'openUrl'; args: { url: string } } }
    | { event: { name: 'openChannel'; context: { path: string } } }
}
export type ResultSurface = {
  version: '1.0'
  createSurface: Omit<BasicChatSurface['createSurface'], 'components'> & {
    components: (BasicChatNode | LinkButton)[]
  }
}

export function integrationResultSurface(card: IntegrationUiCard, surfaceId: string,
  productLabel: string, statusLabel: string): ResultSurface {
  const children = ['header', 'title']
  const nodes: ResultSurface['createSurface']['components'] = [
    { id: 'root', component: 'Card', child: 'body' },
    { id: 'body', component: 'Column', children },
    { id: 'header', component: 'Row', children: ['product', 'status'] },
    { id: 'product', component: 'Text', text: productLabel, variant: 'caption' },
    { id: 'status', component: 'Text', text: statusLabel, variant: 'caption' },
    { id: 'title', component: 'Text', text: card.title },
  ]
  if (card.summary) {
    children.push('summary')
    nodes.push({ id: 'summary', component: 'Text', text: card.summary })
  }
  for (const [i, field] of (card.fields ?? []).entries()) {
    const id = 'field' + i
    children.push(id)
    nodes.push({ id, component: 'Row', children: [id + 'Label', id + 'Value'] },
      { id: id + 'Label', component: 'Text', text: field.label, variant: 'caption' },
      { id: id + 'Value', component: 'Text', text: field.value })
  }
  if (card.actions?.length) {
    const actions: string[] = []
    children.push('actions')
    nodes.push({ id: 'actions', component: 'Row', children: actions })
    for (const [i, action] of card.actions.entries()) {
      const id = 'action' + i
      const child = id + 'Label'
      nodes.push({ id: child, component: 'Text', text: action.label, variant: 'caption' })
      const url = integrationActionHref(action.href, card.kind)
      if (url) {
        nodes.push({ id, component: 'Button', child, variant: action.variant === 'primary' ? 'primary' : 'default',
          action: url.startsWith('/') ? { event: { name: 'openChannel', context: { path: url } } }
            : { functionCall: { '@call': 'openUrl', args: { url } } } })
        actions.push(id)
      } else {
        actions.push(child)
      }
    }
  }
  return { version: '1.0', createSurface: { catalogId: BASIC_CATALOG_ID, surfaceId, components: nodes } }
}
