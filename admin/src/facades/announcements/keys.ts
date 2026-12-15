const root = ['platform-announcements'] as const

export const announcementKeys = {
  all: root,
  releaseHistory: [...root, 'release-history'] as const,
  banner: [...root, 'banner'] as const,
  news: [...root, 'news'] as const,
  newsForUser: (userId: string | undefined) => [...root, 'news', userId] as const,
  operator: [...root, 'operator'] as const,
} as const
