export const platformSkillKeys = {
  all: ['platform-skills'] as const,
  authority: ['platform-skills', 'authority'] as const,
  categories: ['platform-skills', 'categories'] as const,
  skill: (id?: string) => ['platform-skills', 'skill', id] as const,
  review: (id?: string) => ['platform-skills', 'skill', id, 'check'] as const,
  pages: (id?: string) => ['platform-skills', 'pages', id] as const,
  page: (id?: string, pageId?: string) => ['platform-skills', 'page', id, pageId] as const,
  versions: (id: string, pageId: string) => ['platform-skills', 'versions', id, pageId] as const,
}

/** Initial seeding receipt; live data stays in its existing resource keys. */
export const agentSkillsTabKeys = {
  all: ['agent-skills-tab-bootstrap'] as const,
  ready: (agentId: string) => ['agent-skills-tab-bootstrap', agentId] as const,
}
