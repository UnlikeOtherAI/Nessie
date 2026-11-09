import { z } from 'zod'

export const GitHubCiRepositorySchema = z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/).max(200)
export const GitHubCiPullRequestSchema = z.object({
  repository: GitHubCiRepositorySchema,
  number: z.number().int().positive(),
  title: z.string().max(2000),
  url: z.string().url().refine(value => new URL(value).origin === 'https://github.com'),
  updatedAt: z.string().datetime(),
})
export type GitHubCiPullRequest = z.infer<typeof GitHubCiPullRequestSchema>

export const GitHubCiConnectionSchema = z.object({
  preferenceScope: z.string(),
  appPath: z.string(),
  status: z.enum(['disconnected', 'ready', 'reconnect', 'unsupported']),
  incomplete: z.boolean(),
})
export type GitHubCiConnection = z.infer<typeof GitHubCiConnectionSchema>

export const GitHubCiQuerySchema = z.object({
  repositories: z.array(GitHubCiRepositorySchema).max(200),
  perRepository: z.number().int().min(1).max(20).default(3),
  sort: z.enum(['newest', 'oldest', 'repository']).default('newest'),
})
export type GitHubCiQuery = z.infer<typeof GitHubCiQuerySchema>
export const GitHubCiReportSchema = z.object({
  pullRequests: z.array(GitHubCiPullRequestSchema),
  incomplete: z.boolean(),
  checkedAt: z.string().datetime(),
})
export type GitHubCiReport = z.infer<typeof GitHubCiReportSchema>
