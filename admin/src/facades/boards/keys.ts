// Board sharing caches are keyed by the reader's selected team and person, so a
// team or account switch never shows another reader's teams or received boards.
type Reader = string | undefined

export const boardSharingKeys = {
  all: ['board-sharing'] as const,
  board: (teamId: Reader, userId: Reader, projectId: string, boardId: string) =>
    ['board-sharing', teamId, userId, projectId, boardId] as const,
}

export const sharedBoardKeys = {
  all: ['shared-boards'] as const,
  list: (teamId: Reader, userId: Reader) => ['shared-boards', teamId, userId] as const,
  detail: (teamId: Reader, userId: Reader, id: string) => ['shared-boards', teamId, userId, id] as const,
}
