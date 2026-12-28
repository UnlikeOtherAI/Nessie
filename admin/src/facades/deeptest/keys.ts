// DeepTest cache keys. Follows src/lib/query-keys.ts family-root invariants.

export const deepTestKeys = {
  all: ['deeptest'] as const,
  access: ['deeptest', 'access'] as const,
  inference: ['deeptest', 'inference'] as const,
  projects: ['deeptest', 'projects'] as const,
  project: (projectId: string) => ['deeptest', 'projects', projectId] as const,
  /** One review of the project; the latest under an id of its own, since which one that is changes. */
  review: (projectId: string, reviewId: string | null) =>
    ['deeptest', 'projects', projectId, 'review', reviewId ?? 'latest'] as const,
  finding: (projectId: string, findingId: string) =>
    ['deeptest', 'projects', projectId, 'findings', findingId] as const,
} as const
