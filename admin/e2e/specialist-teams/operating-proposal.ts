import type { AgentCardDiagram, AgentCardPresenter } from '@nessie/schemas'

export const operatingDiagram: AgentCardDiagram = {
  type: 'diagram',
  nodes: [
    { id: 'cto', label: 'CTO', kind: 'agent', status: 'needs_setup', detail: 'Create the coordinator after review.' },
    { id: 'pm', label: 'Project manager', kind: 'agent', status: 'needs_setup',
      detail: 'Create a specialist that reviews ticket changes and reports to the CTO.' },
    { id: 'board', label: 'Engineering board', kind: 'system', systemScope: 'internal', status: 'ready',
      detail: 'Existing internal board inspected. It contains six open tickets.' },
    { id: 'jira', label: 'Jira', kind: 'system', systemScope: 'external', status: 'unverified',
      detail: 'Import and update capabilities have not been verified. Keep Jira authoritative until you choose.' },
    { id: 'webhook', label: 'Ticket change', kind: 'trigger', status: 'unverified',
      detail: 'Verify webhook availability and permission before proposing automatic updates.' },
  ],
  edges: [
    { from: 'cto', to: 'pm', kind: 'delegation', label: 'Ticket planning', status: 'needs_setup',
      detail: 'The CTO reviews the project manager’s proposed work before assigning implementation.' },
    { from: 'pm', to: 'board', kind: 'read', label: 'Inspect open work', status: 'ready',
      detail: 'Internal ticket reading is available; grant it to the new agent after review.' },
    { from: 'pm', to: 'jira', kind: 'write', label: 'Browser updates', status: 'needs_setup',
      detail: 'A browser session and an account allowed to edit tickets are still required.' },
    { from: 'jira', to: 'board', kind: 'sync', label: 'Import or ongoing mirror?', status: 'unverified',
      detail: 'Choose one-time import or ongoing synchronization; neither is connected yet.' },
    { from: 'webhook', to: 'pm', kind: 'trigger', label: 'Review ticket change', status: 'unverified',
      detail: 'Use an authenticated webhook if supported, otherwise agree a polling schedule.' },
  ],
}

export const operatingCard: AgentCardPresenter = {
  cardId: '00000000-0000-4000-8000-000000000081',
  agentId: '00000000-0000-4000-8000-000000000082', agentName: 'Head of HR',
  messageId: '00000000-0000-4000-8000-000000000083',
  threadId: '00000000-0000-4000-8000-000000000084',
  title: 'Your delivery team', subtitle: 'Review the structure and connections before setup',
  message: 'I found your Engineering board. We still need to verify how Jira should connect.',
  action: 'respond', status: 'open', resolution: null, browserLogin: null, expiresAt: null, service: null,
  waitingFor: [],
  blocks: [operatingDiagram, { type: 'fields', items: [
    { label: 'Decision needed', value: 'Use the internal board, import Jira once, or keep a mirror?' },
    { label: 'Before activation', value: 'Verify Jira access and events. Confirm who may approve ticket updates.' },
  ] }],
  actions: [
    { key: 'accept', label: 'Hire the team', style: 'primary', submits: true },
    { key: 'edit', label: 'Edit', style: 'secondary', submits: false },
    { key: 'decline', label: 'Decline', style: 'danger', submits: false },
  ],
}

export const respondToOperatingCard = (actionKey: string) => {
  operatingCard.status = 'resolved'
  operatingCard.action = 'none'
  operatingCard.resolution = {
    actionKey, actionLabel: operatingCard.actions.find((action) => action.key === actionKey)!.label,
    at: '2026-09-28T12:00:00.000Z', byUserId: '00000000-0000-4000-8000-000000000085',
    byName: 'Reviewer', values: {}, secrets: {},
  }
  return { cardId: operatingCard.cardId, status: 'resolved', responseMessageId: 'answer' }
}
