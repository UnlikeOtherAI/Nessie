import type { TicketWorkHistoryEntry } from '@nessie/schemas'
import { DelegatedTicketIdentity } from '../../shared/DelegatedTicketIdentity'
import { ticketWorkHistoryLine } from './ticket-work-presentation'

export const TicketWorkHistoryLine = ({ entry }: { entry: TicketWorkHistoryEntry }) => {
  const owner = entry.delegatedOwner ?? entry.byDelegatedOwner
  const line = ticketWorkHistoryLine(entry)
  return owner
    ? <DelegatedTicketIdentity owner={owner} label={ticketWorkHistoryLine(entry, true)}>{line}</DelegatedTicketIdentity>
    : line
}
