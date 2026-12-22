import { useLocation, type To } from 'react-router-dom'

/**
 * Where a ticket of this project opens: its board with `?task=`, pushed, so
 * Back returns to the ticket the reader came from. On the project's board the
 * reader's own view and filters are kept; anywhere else — a ticket open over
 * a conversation — the board opens on the ticket. A ticket of another project
 * names its own.
 */
export const useTicketLink = (projectId: string | null | undefined) => {
  const location = useLocation()
  return (taskId: string, ticketProjectId: string | null | undefined = projectId): { state: unknown; to: To } => {
    const pathname = `/projects/${ticketProjectId ?? ''}/board`
    const params = new URLSearchParams(location.pathname === pathname ? location.search : '')
    params.set('task', taskId)
    params.delete('taskTab')
    return { state: location.state, to: { pathname, search: `?${params.toString()}` } }
  }
}
