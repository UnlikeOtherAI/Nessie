export const savedReplyKeys = {
  all: ['comms-saved-replies'] as const,
  spaces: (teamId: string) => ['comms-saved-replies', 'spaces', teamId] as const,
  search: (spaceId: string, query: string) =>
    ['comms-saved-replies', 'search', spaceId, query] as const,
}
