// DeepTest cache keys. Follows src/lib/query-keys.ts family-root invariants.

export const deepTestKeys = {
  all: ['deeptest'] as const,
  access: ['deeptest', 'access'] as const,
  projects: ['deeptest', 'projects'] as const,
  project: (projectId: string) => ['deeptest', 'projects', projectId] as const,
  finding: (projectId: string, findingId: string) =>
    ['deeptest', 'projects', projectId, 'findings', findingId] as const,
} as const
