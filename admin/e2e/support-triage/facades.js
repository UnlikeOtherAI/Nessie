import { useLiveTask, useLiveTickets } from './live.js'
const state = location.search.slice(1)
const revoked = state === 'revoked'
const visible = !['restricted', 'dismissed'].includes(state)
const triage = revoked ? 'assessed' : state === 'closed' ? 'dismissed' : state
export const useOpenRoute = () => route => { document.body.dataset.open = route }
export const Icon = () => null
export const fieldLabelClass = 'text-sm'
export const useCommsEndpoints = () => ({ data: { endpoints: [
  { id: 'email', label: 'Email', canManageAgents: location.search !== '?dismissed', status: 'active' },
  { id: 'mine', label: 'Personal', canManageAgents: true, audience: 'personal', status: 'active' },
] } })
export const useProjects = () => ({ data: [{ id: 'billing', name: 'Billing' }, { id: 'empty', name: 'Empty' }] })
export const useProjectBoards = projectId => ({ data: projectId === 'billing' ? [
  { id: 'bugs', name: 'Bugs' }, { id: 'qa', name: 'QA' }, { id: 'import', name: 'Import', managedSourceId: 'external' },
] : [] })
export const useConversationTickets = state === 'live' ? useLiveTickets : () => ({ isError: revoked, data: {
  tickets: visible ? [{ taskId: 'one', projectId: 'billing', title: 'Export',
    status: triage === 'assessed' ? 'in_progress' : 'inbox', triage }] : [],
  hidden: location.search === '?restricted' ? 1 : 0,
} })
export const usePresentedTask = state === 'live' ? useLiveTask : () => ({ isError: revoked, data: { status: 'in_progress', supportSources: {
  triage, restricted: visible ? 1 : 3, sources: visible ? [
    { conversationId: 'one', channel: 'Email' }, { conversationId: 'two', channel: 'Chat' },
  ] : [],
} } })
