import type { TaskRecord } from '@nessie/schemas'

export const ticketPeopleName = (params: URLSearchParams): string | null => params.get('people') === 'null'
  ? null : params.get('people') === 'former' ? 'Bývalá Žofie 🍵' : 'Žofie Černá 🍵'

/** Only the narrow attribution scenario changes this fixture's ticket and stale directory. */
export const applyTicketPeopleFixture = (
  params: URLSearchParams, task: TaskRecord, users: Array<{ id: string; displayName: string }>,
) => {
  if (!params.has('people')) return
  task.assigneeName = ticketPeopleName(params)
  task.ownerName = ticketPeopleName(params)
  const index = users.findIndex((user) => user.id === task.assigneeUserId)
  if (index === -1) return
  if (params.get('people') === 'former') users.splice(index, 1)
  else users[index]!.displayName = 'Stale roster'
}
