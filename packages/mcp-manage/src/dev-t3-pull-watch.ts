import { z } from 'zod'

// T3 reports a completed turn as waiting when it is watching a pull request.
// The first page carries both the host link and the awaited task. Match T3's
// structured watch id and discard the id, description and link metadata.
const watch = z.object({
  status: z.literal('waiting'), activeRunId: z.null(), pendingRequestCount: z.literal(0),
  blockedOnThreadWait: z.literal(false).optional(),
  openPullRequestCount: z.literal(1),
  pullRequests: z.tuple([z.object({
    watching: z.literal(true), state: z.literal('open'), url: z.string().max(1024),
    host: z.string().min(1).max(255), repository: z.string().min(1).max(512),
    number: z.number().int().positive().safe(),
  })]),
  pendingBackgroundTasks: z.tuple([z.object({
    kind: z.literal('monitor'), taskId: z.string().max(1024), awaited: z.literal(true),
    runId: z.never().optional(),
  })]),
})

// Intersect this projection with the ordinary thread result. A partial or old
// response remains readable and supplies no evidence for sending feedback.
export const pullWatchEvidence = z.unknown().transform((raw): { solePullWatch?: true } => {
  const result = watch.safeParse(raw)
  if (!result.success) return {}
  const { pullRequests: [pull], pendingBackgroundTasks: [task] } = result.data
  const repo = pull.host.toLowerCase() + '/' + pull.repository.toLowerCase()
  if (task.taskId !== 'pull-request-watch:' + repo + '#' + pull.number) return {}
  const url = pull.url.toLowerCase()
  return url === 'https://' + repo + '/pull/' + pull.number || url === 'https://' + repo + '/pulls/' + pull.number
    ? { solePullWatch: true } : {}
})
