export const announcementKeys = {
  newsSummary: (userId: string | undefined) => ['platform-announcements', 'news', userId, 'summary'] as const,
  banner: ['platform-announcements', 'banner'] as const,
  news: ['platform-announcements', 'news'] as const,
  newsForUser: (userId: string | undefined) => ['platform-announcements', 'news', userId] as const,
  operator: ['platform-announcements', 'operator'] as const,
}
