// Task cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const taskKeys = {
  documentLinks: (taskId?: string) => ['tasks', 'document-links', taskId ?? 'none'] as const,
  all: ['tasks'] as const,
  // Deliberately NOT nested (see the header). The optimistic task-status patch
  // sweeps task arrays under `['tasks']`; the assignee list is `AssignableUser[]`, so
  // nesting it would hand that sweep a foreign shape and cancel its fetch on
  // every drag.
  assignees: ['task-assignees'] as const,
  documents: (taskId?: string) => ['task-pages', taskId ?? 'none'] as const,
  checklist: (taskId?: string) => ['tasks', 'checklist', taskId ?? 'none'] as const,
  // An object (`{ evals, progress }`), never an array, so the board's optimistic sweep skips it.
  evals: (taskId?: string) => ['tasks', 'evals', taskId ?? 'none'] as const,
  // An object (`{ taskId, dependencies, blocking }`), never an array, for the same reason.
  dependencies: (taskId?: string) => ['tasks', 'dependencies', taskId ?? 'none'] as const,
  // Every open list: a ticket's title, type or status shows in the lists it is named in.
  dependenciesAll: ['tasks', 'dependencies'] as const,
  // Nested under the root so `taskKeys.all` — every task mutation and every
  // `task.updated` nudge — also refreshes an open ticket's activity. Both are
  // stored as objects (an infinite-query page set, a `{ attachments }`
  // envelope), never as an array, so the board's optimistic sweep over
  // ['tasks'] skips them rather than patching a foreign shape.
  comments: (taskId?: string) => ['tasks', 'comments', taskId ?? 'none'] as const,
  attachments: (taskId?: string) => ['tasks', 'attachments', taskId ?? 'none'] as const,
  // Deliberately NOT nested, for the same reason `assignees` is not: a ticket
  // card shown in a conversation reads one TaskRecord, and the optimistic
  // sweep over ['tasks'] would hand a single record an array patch.
  presented: (taskId?: string) => ['task-presented', taskId ?? 'none'] as const,
  presentedAll: ['task-presented'] as const,
  // Exactly these tickets (their ids, comma-joined), as a chat ticket list
  // reads one page of its pointer. Under the root and an array of
  // TaskRecord, so a move, a save or a `task.updated` nudge redraws an open
  // list, and the optimistic sweep over ['tasks'] patches its rows like any
  // board's.
  listed: (idList?: string) => ['tasks', 'listed', idList ?? 'none'] as const,
  listedAll: ['tasks', 'listed'] as const,
  // Every ticket the reader holds, for planning time for them on the Calendar: an array of
  // TaskRecord under the root, so a ticket that is finished or handed on leaves it.
  mine: ['tasks', 'mine'] as const,
  // Aggregate and per-project boards share the family root, so one invalidate
  // or optimistic write reaches every board at once.
  forProject: (projectId?: string) => ['tasks', projectId ?? 'all'] as const,
  // One board's placed task list. Nested under the project's own key so a
  // move, an archive or a realtime nudge reaches every board of that project
  // with one invalidate, rather than needing the board ids to hand.
  forBoard: (projectId?: string, boardId?: string) =>
    ['tasks', projectId ?? 'all', 'board', boardId ?? 'none'] as const,
  boardCards: (projectId?: string, boardId?: string) =>
    ['tasks', projectId ?? 'all', 'board', boardId ?? 'none', 'cards'] as const,
  // What the project sees of agents' ticket work (docs/standards/ticket-work.md
  // → "What the project sees"). Under the root, so every task mutation and
  // `task.updated` nudge refreshes them too; both are objects, never arrays, so
  // the board's optimistic sweep over ['tasks'] skips them. A trigger write
  // refreshes every board's badges through `boardWorkAll`.
  workAll: ['tasks', 'work'] as const,
  work: (taskId?: string) => ['tasks', 'work', taskId ?? 'none'] as const,
  // What changed on a ticket, paged (an infinite-query object, never an
  // array). Under the root like comments and attachments, so a change to the
  // ticket and every `task.updated` nudge refresh an open Activity tab.
  history: (taskId?: string) => ['tasks', 'history', taskId ?? 'none'] as const,
  // An epic's tickets, paged (an infinite-query object, never an array), and
  // the searches behind the Epic field and *Add existing…* (arrays of
  // TaskRecord, which the optimistic sweep may patch like any board's). Under
  // the root, so a save or a `task.updated` nudge refreshes an open epic.
  epicTickets: (epicId?: string) => ['tasks', 'epic-tickets', epicId ?? 'none'] as const,
  // Every open epic's list: a ticket's eval progress shows on its epic's row too.
  epicTicketsAll: ['tasks', 'epic-tickets'] as const,
  ticketSearch: (search: string) => ['tasks', 'ticket-search', search] as const,
  ticketSearchAll: ['tasks', 'ticket-search'] as const,
  boardWorkAll: ['tasks', 'board-work'] as const,
  boardWorkForProject: (projectId: string) => ['tasks', 'board-work', projectId] as const,
  boardWork: (projectId?: string, boardId?: string) =>
    ['tasks', 'board-work', projectId ?? 'none', boardId ?? 'none'] as const,
}
