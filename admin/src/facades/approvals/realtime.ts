import type { QueryClient } from '@tanstack/react-query'
import type { WsServerMessage } from '../agents/realtime-snapshot'
import { approvalKeys } from './keys'

/** Reconnect and content-free server events re-read each card through its current reader gate. */
export const invalidateApprovalRealtime = (queryClient: QueryClient, message: WsServerMessage): void => {
  if (message.type === 'subscribed' || (message.type === 'event' && (
    message.event === 'approval.needed' || message.event === 'approval.resolved'
    || message.event === 'task.activity' || message.event === 'agent.updated'
    || (message.event === 'run.updated' && ['completed', 'failed', 'cancelled'].includes(message.data.status))
  ))) void queryClient.invalidateQueries({ queryKey: approvalKeys.all })
}
