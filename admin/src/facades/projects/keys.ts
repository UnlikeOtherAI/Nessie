// Project cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const projectKeys = {
  all: ['projects'] as const,
  // Nested so creating, renaming, deleting a project or changing its members —
  // all of which invalidate `projects` — refresh the directory too.
  directory: ['projects', 'directory'] as const,
  // Nested so the family rule holds. The cost is that create/rename/delete
  // project and add/remove member, which already invalidate `projects`, now
  // also refetch a mounted board — one cheap `GET /api/v1/tasks/projects/:id/boards`
  // read. The payload is the boards with their columns and carries no project
  // name, so this is about reachability, not about a rename showing through.
  boards: (projectId: string) => ['projects', projectId, 'boards'] as const,
  archivedBoards: (projectId: string) => ['projects', projectId, 'boards', 'archived'] as const,
  // Nested under the board so deleting a board reaches its watcher list too.
  boardWatchers: (projectId: string, boardId: string) =>
    ['projects', projectId, 'boards', boardId, 'watchers'] as const,
  // Nested for the same reason as `boards`: a definition change alters what
  // every card of the project renders.
  fields: (projectId: string) => ['projects', projectId, 'fields'] as const,
  // Nested for the same reason as `fields`: a label rename or recolour alters
  // every card that carries it, and deleting the project takes them with it.
  // The family root of every board's labels: the project-wide read lives here
  // and each board's list nests under it, so the realtime `board.updated`
  // handler's one invalidation of this key reaches every board.
  labels: (projectId: string) => ['projects', projectId, 'labels'] as const,
  // One board's labels (a label belongs to a board). Nested under `labels`.
  boardLabels: (projectId: string, boardId: string) =>
    ['projects', projectId, 'labels', boardId] as const,
  // A board's ticket types, nested for the reason labels are: a rename,
  // recolour, re-mark or delete alters every card that carries one. The
  // project form is the family root the realtime `board.updated` invalidates;
  // each board's list nests under it.
  types: (projectId: string, boardId?: string) =>
    boardId
      ? (['projects', projectId, 'types', boardId] as const)
      : (['projects', projectId, 'types'] as const),
  // Nested for the same reason: attaching or removing a source changes what
  // the project's boards show.
  sources: (projectId: string, boardId?: string) =>
    boardId
      ? (['projects', projectId, 'sources', boardId] as const)
      : (['projects', projectId, 'sources'] as const),
  // One attached source, with its mapping. Nested under the project's source
  // list so attaching or removing one reaches the detail too.
  source: (projectId: string, sourceId?: string) =>
    ['projects', projectId, 'sources', sourceId ?? 'none'] as const,
  linearBoardSetup: (projectId: string, sourceId: string) =>
    ['projects', projectId, 'sources', sourceId, 'linear-boards'] as const,
  // Deliberately NOT nested (see the header). Insights is a velocity/burndown
  // report built from one query per completed iteration plus a task-event scan,
  // and nothing that invalidates `projects` — rename, delete, membership, board
  // style — can change it. Nesting would re-run the report for no new data.
  insights: (projectId: string) => ['project-insights', projectId] as const,
  // Nested so the project mutations that already refresh `projects` reach the
  // membership list too.
  members: (projectId: string | null) => ['projects', projectId, 'members'] as const,
  // Nested under `projects` so board/settings/document mutations refresh readiness too.
  qualityReadiness: (projectId: string) => ['projects', projectId, 'quality-readiness'] as const,
}
