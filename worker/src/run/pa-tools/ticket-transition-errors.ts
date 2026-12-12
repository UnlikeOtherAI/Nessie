/** Status-only transitions cannot collapse a managed provider workflow into lifecycle categories. */
export const throwTicketTransitionError = (changed: { error: string; from?: string }, status: string): never => {
  if (changed.error === 'NOT_FOUND') throw new Error('Ticket not found.')
  if (changed.error === 'SOURCE_MANAGED_COLUMN_REQUIRED') {
    throw new Error('This ticket uses managed Linear states. Use ticket_move with a valid column ID to choose its state.')
  }
  throw new Error(`Cannot transition this ticket from ${changed.from ?? 'its current status'} to ${status}.`)
}
