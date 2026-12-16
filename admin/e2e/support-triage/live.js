import { useQuery } from '@tanstack/react-query'
import { taskKeys } from '../../src/facades/tasks/keys'
import { customerCommsKeys } from '../../src/facades/comms/keys'

// Only the session and socket transport are synthetic. An event must reach
// the production handler to refresh these otherwise indefinitely fresh reads.
export const useAuthSession = () => ({
  me: { context: { organizationId: 'fixture', teamId: 'team' }, user: { id: 'reader' } }, token: 'fixture',
})
export const readTeamContentContext = () => ({ key: 'fixture', generation: 1 })
export const useTeamContentContext = readTeamContentContext
export const subscribeAgentActivity = (_, subscription) => {
  window.notify = subscription.onMessage
  return { unsubscribe() { delete window.notify } }
}
export const useLiveTask = id => useQuery({ queryKey: taskKeys.presented(id), staleTime: Infinity,
  queryFn: () => window.readTask() })
export const useLiveTickets = id => useQuery({ queryKey: customerCommsKeys.conversationTickets(id),
  staleTime: Infinity, queryFn: () => window.readTickets() })
