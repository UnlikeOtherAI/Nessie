const root = ['platform-announcements'] as const

export const announcementKeys = {
  all: root,
  releaseHistory: [...root, 'release-history'] as const,
  banner: [...root, 'banner'] as const,
  news: [...root, 'news'] as const,
  newsForUser: (userId: string | undefined, teamId?: string | null) => [...root, 'news', userId, teamId] as const,
  operator: [...root, 'operator'] as const,
} as const
