import { z } from 'zod'
import type { Request } from './dev-ticket-pull-request.js'
import { pullRequestMarker, type TicketWriter } from './dev-ticket-writer.js'
import { digest, repositoryRoot } from './dev-ticket-workspace.js'

const sha = z.string().regex(/^[a-f0-9]{40,64}$/)
const id = z.union([z.number().int().positive().safe(), z.string().regex(/^[1-9]\d{0,19}$/)]).transform(String)
const timestamp = z.string().datetime({ offset: true })
const repository = z.object({ id, full_name: z.string() })
const user = z.object({ id: id.optional(), login: z.string().optional(), type: z.string().optional(),
  is_bot: z.boolean().optional() }).nullish()
const ref = z.object({ ref: z.string().min(1).max(255), label: z.string().max(512).optional(),
  sha, repo: repository.nullable() })
const pull = z.object({ number: z.number().int().positive(), user, body: z.string().nullish(),
  state: z.enum(['open', 'closed']), merged: z.boolean(), merge_commit_sha: sha.nullish(),
  mergeable: z.boolean().nullish(), base: ref, head: ref, updated_at: timestamp,
  node_id: z.string().max(256).optional(), draft: z.boolean().optional() })
const discussion = z.object({ id, user, body: z.string().nullish(), created_at: timestamp.nullish(),
  updated_at: timestamp.nullish(), submitted_at: timestamp.nullish(),
  commit_id: z.union([sha, z.literal('').transform(() => null)]).nullish() })
const review = discussion.extend({ state: z.string(), dismissed: z.boolean().optional(),
  comments_count: z.number().int().nonnegative().optional() })
const inline = discussion.extend({ pull_request_review_id: id.nullish(), resolver: user,
  line: z.number().int().nullish(), position: z.number().int().nullish(), path: z.string().nullish() })
const status = z.object({ id, context: z.string(), creator: user, state: z.string().optional(),
  status: z.string().optional() })
const check = z.object({ id, name: z.string(), status: z.string(), conclusion: z.string().nullish(),
  head_sha: sha, app: z.object({ id }).nullish() })
const action = z.object({ id, workflow_id: z.union([id, z.string()]), status: z.string(),
  conclusion: z.string().nullish(), head_sha: sha.optional(), commit_sha: sha.optional() })

const listSize = 50
const maxPages = 20
const maxRequests = 120
const forgejoInlineBatch = 24
const readTimeoutMs = 55_000

export const repositoryFeedbackSnapshot = z.object({
  head: sha, base: sha, state: z.enum(['open', 'closed', 'merged']), mergeCommit: sha.nullable(),
  followUps: z.array(z.object({ number: z.number().int().positive(), mergeCommit: sha })).max(5).optional(),
  conflicts: z.enum(['present', 'clear', 'unknown']), queue: z.enum(['queued', 'clear', 'unknown']),
  draft: z.boolean(), forgejoInlineCursor: id.nullable().optional(), discussion: z.record(z.string(), z.object({
    revision: z.string(), bot: z.boolean(), replayable: z.boolean().optional(), objection: z.boolean(),
    path: z.enum(['comment', 'review', 'inline']), id, at: z.string().nullable(),
  })), checks: z.record(z.string(), z.object({ id, kind: z.enum(['status', 'check', 'action']), state: z.enum([
    'pending', 'passed', 'failed', 'neutral', 'unknown',
  ]), rerun: z.boolean().optional() })),
  incomplete: z.array(z.enum(['comments', 'reviews', 'inline', 'statuses', 'checks', 'actions', 'queue'])),
})
export type RepositoryFeedbackSnapshot = z.infer<typeof repositoryFeedbackSnapshot>
export type FeedbackDiscussion = RepositoryFeedbackSnapshot['discussion'][string]
export type FeedbackCheck = RepositoryFeedbackSnapshot['checks'][string]

const isBot = (actor: z.infer<typeof user>) => actor?.type === 'Bot' || actor?.is_bot === true
const checkState = (value: string): FeedbackCheck['state'] => {
  switch (value.toLowerCase()) {
    case 'success': return 'passed'
    case 'failure': case 'failed': case 'error': case 'timed_out': case 'action_required': case 'startup_failure':
      return 'failed'
    case 'pending': case 'waiting': case 'requested': case 'in_progress': case 'running': case 'queued':
    case 'blocked': return 'pending'
    case 'neutral': case 'skipped': case 'cancelled': case 'canceled': return 'neutral'
    default: return 'unknown'
  }
}

const queueResult = z.object({ errors: z.array(z.unknown()).optional(), data: z.object({ node: z.object({
  number: z.number().int(), headRefOid: sha, baseRefOid: sha,
  mergeQueueEntry: z.object({ id: z.string() }).nullable(),
}) }) })

/** All paths are constructed from the workspace allowlist, immutable IDs and page numbers.
 * The only POST is a fixed, read-only GitHub GraphQL query. Do not pass through host URLs or text. */
export async function readRepositoryFeedback(writer: TicketWriter, request: Request, options: {
  stateOnly?: boolean; singlePull?: boolean; inlineCursor?: string | null; onRateLimit?: (until: Date) => void
} = {})
  : Promise<RepositoryFeedbackSnapshot> {
  const route = writer.intent.repository
  const github = route.provider === 'github'
  const root = repositoryRoot(route)
  const pr = root + '/pulls/' + writer.prNumber
  const deadline = AbortSignal.timeout(readTimeoutMs)
  let requests = 0
  let rateLimited = false
  const withinBudget = (path: string, query?: Record<string, unknown>, onHeaders?: (headers: Headers) => void,
    final = false) => {
    deadline.throwIfAborted()
    if (rateLimited) throw new Error('Repository host has paused reads')
    // Always reserve a request for the final identity and candidate confirmation.
    if (requests >= maxRequests - Number(!final)) throw new Error('Repository read budget exhausted')
    requests++
    return request(path, query, { signal: deadline, onHeaders: headers => {
      const retryAfter = headers.get('retry-after')
      const reset = headers.get('x-ratelimit-reset')
      const now = Date.now()
      const retryAt = retryAfter && (/^\d+$/.test(retryAfter)
        ? now + Number(retryAfter) * 1000 : Date.parse(retryAfter))
      const until = retryAt || (reset && headers.get('x-ratelimit-remaining') === '0' ? Number(reset) * 1000 : 0)
      if (Number.isFinite(until) && until > now) {
        rateLimited = true
        options.onRateLimit?.(new Date(Math.min(until, now + 86_400_000)))
      }
      onHeaders?.(headers)
    } })
  }
  const read = withinBudget
  const sameRepo = (repo: z.infer<typeof repository> | null) => repo?.id === route.repositoryId
    && (github || repo.full_name.toLowerCase() === route.repository.toLowerCase())
  const originalBranch = (row: z.infer<typeof pull>) => row.head.ref === writer.branch
    || !github && row.state === 'closed' && row.head.ref === `refs/pull/${row.number}/head`
      && (row.head.label === writer.branch
        || row.head.label === route.repository.split('/')[0] + ':' + writer.branch)
  const belongs = (row: z.infer<typeof pull>) => sameRepo(row.base.repo)
    && sameRepo(row.head.repo) && originalBranch(row) && row.base.ref === route.base
    && row.user?.login?.toLowerCase() === route.publisher.toLowerCase()
    && row.body?.split(/\r?\n/).includes(pullRequestMarker(writer))
  const valid = (row: z.infer<typeof pull>) => row.number === writer.prNumber && belongs(row)
  const identity = z.object({ login: z.string() }).parse(await read('/user'))
  const liveRepository = repository.parse(await read(root))
  if (!sameRepo(liveRepository) || identity.login.toLowerCase() !== route.publisher.toLowerCase()) {
    throw new Error('Publisher repository identity changed')
  }
  const first = pull.parse(await read(pr))
  if (!valid(first)) throw new Error('Pull request ownership changed')
  const head = first.head.sha
  const evidence: RepositoryFeedbackSnapshot = { head, base: first.base.sha,
    state: first.merged ? 'merged' : first.state, mergeCommit: first.merged ? first.merge_commit_sha ?? null : null,
    conflicts: first.mergeable == null ? 'unknown' : first.mergeable ? 'clear' : 'present',
    queue: 'unknown', draft: first.draft ?? false, discussion: {}, checks: {}, incomplete: [] }
  // A writer can land a second repair PR from the same branch before the ticket closes.
  // Keep the original binding. A list entry alone never proves a merge or authorizes delivery.
  if (github && first.merged && !writer.workUnitId && !options.singlePull) {
    const query = new URLSearchParams({ state: 'closed', base: route.base, per_page: '10',
      head: liveRepository.full_name.split('/')[0] + ':' + writer.branch })
    const listed = await read(root + '/pulls?' + query).catch(() => undefined)
    const candidates = z.array(z.object({ number: z.number().int().positive().safe() })).safeParse(listed)
    const followUps = []
    for (const number of new Set(candidates.data?.map(row => row.number).filter(n => n > first.number).slice(0, 5))) {
      const row = pull.safeParse(await read(root + '/pulls/' + number).catch(() => undefined)).data
      if (row && row.number === number && row.state === 'closed' && row.merged && row.merge_commit_sha && belongs(row)) {
        followUps.push({ number, mergeCommit: row.merge_commit_sha })
      }
    }
    if (followUps.length) evidence.followUps = followUps
  }
  if (options.stateOnly) return evidence

  const page = async <T>(path: string, parse: (wire: unknown) => T[], parameters: Record<string, string> = {}) => {
    const rows: T[] = []
    for (let index = 1; index <= maxPages; index++) {
      let link: string | null = null
      let headerTotal: string | null = null
      const wire = await read(path + '?' + new URLSearchParams({ ...parameters,
        [github ? 'per_page' : 'limit']: String(listSize), page: String(index) }), undefined, headers => {
        link = headers.get('link')
        headerTotal = headers.get('x-total-count')
      })
      const values = parse(wire)
      rows.push(...values)
      const bodyTotal = z.object({ total_count: z.number().int().nonnegative() }).safeParse(wire).data?.total_count
      const total = headerTotal === null ? bodyTotal : z.coerce.number().int().nonnegative().safeParse(headerTotal).data
      const next = /;\s*rel="?next"?(?:\s*[,;]|\s*$)/i.test(link ?? '')
      if (next || total !== undefined && rows.length < total) {
        if (!values.length) throw new Error('Repository list ended before its advertised total')
        continue
      }
      if (total !== undefined || link !== null || !values.length) return rows
    }
    throw new Error('Repository list exceeds the verification budget')
  }
  const parseList = <S extends z.ZodTypeAny>(schema: S) => (wire: unknown): z.output<S>[] =>
    z.array(schema).parse(wire)
  const incomplete = evidence.incomplete
  const group = async <T>(name: typeof incomplete[number], readGroup: () => Promise<T>) => {
    try { return await readGroup() } catch { incomplete.push(name); return undefined }
  }
  const commits = root + '/commits/' + head
  const comments = await group('comments', () => page(root + '/issues/' + first.number + '/comments', parseList(discussion)))
  const reviews = await group('reviews', () => page(pr + '/reviews', parseList(review)))
  // Finish the CI lanes before spending requests on Forgejo's per-review reads.
  const [statuses, checks, actions, queue] = await Promise.all([
    group('statuses', () => page(commits + '/statuses', parseList(status))),
    github ? group('checks', () => page(commits + '/check-runs', wire =>
      z.object({ check_runs: z.array(check) }).parse(wire).check_runs, { filter: 'latest' })) : undefined,
    group('actions', () => page(root + '/actions/runs', wire =>
      z.object({ workflow_runs: z.array(action) }).parse(wire).workflow_runs, { head_sha: head })),
    group('queue', async () => {
      if (first.state === 'closed') return 'clear' as const
      if (!github || !first.node_id) throw new Error('Queue state unavailable from this connection')
      const result = queueResult.parse(await read('/graphql', { variables: { id: first.node_id },
        query: 'query($id:ID!){node(id:$id){... on PullRequest{number headRefOid baseRefOid mergeQueueEntry{id}}}}' }))
      const node = result.data.node
      if (result.errors?.length || node.number !== first.number || node.headRefOid !== head
        || node.baseRefOid !== first.base.sha) throw new Error('Queue candidate changed')
      return node.mergeQueueEntry ? 'queued' as const : 'clear' as const
    }),
  ])
  const inlineComments = await group('inline', async () => {
    if (github) return page(pr + '/comments', parseList(inline))
    if (!reviews) throw new Error('Reviews unverified')
    const entries = reviews.filter(entry => entry.comments_count !== 0)
      .sort((a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0)
    const cursor = options.inlineCursor
    const after = cursor ? entries.filter(entry => BigInt(entry.id) > BigInt(cursor)) : entries
    const pending = after.length ? after : entries
    const batch = pending.slice(0, forgejoInlineBatch)
    const rows: z.infer<typeof inline>[] = []
    // The batch is current evidence. Unvisited reviews stay unverified until
    // sampled and are never reported as removed from a partial snapshot.
    let complete = batch.length === entries.length
    for (const entry of batch) {
      try {
        rows.push(...parseList(inline)(await read(pr + '/reviews/' + entry.id + '/comments')))
      } catch { complete = false }
    }
    if (!complete) incomplete.push('inline')
    evidence.forgejoInlineCursor = batch.length < pending.length ? batch.at(-1)?.id ?? null : null
    return rows
  })
  const latest = pull.parse(await withinBudget(pr, undefined, undefined, true))
  // A read across a moving candidate cannot confirm its checks or discussion.
  if (!valid(latest) || latest.head.sha !== head || latest.base.sha !== first.base.sha
    || latest.state !== first.state || latest.updated_at !== first.updated_at || latest.merged !== first.merged
    || latest.mergeable !== first.mergeable || latest.draft !== first.draft) throw new Error('Pull request changed during verification')

  evidence.queue = queue ?? 'unknown'
  incomplete.sort()
  const observers = new Map(reviews?.map(entry => [entry.id, entry.user]))
  const add = (path: FeedbackDiscussion['path'], row: z.infer<typeof discussion>, actor = row.user,
    state?: string, location?: unknown, objection = false) => {
    evidence.discussion[path + ':' + row.id] = { id: row.id, path, bot: isBot(actor), objection,
      at: row.updated_at ?? row.submitted_at ?? row.created_at ?? null,
      revision: digest([row.body ?? '', actor?.id ?? null, state ?? null, row.commit_id ?? null, location ?? null]) }
  }
  for (const row of comments ?? []) add('comment', row)
  const currentOpinion = new Map<string, string>()
  for (const row of [...(reviews ?? [])].sort((a, b) => (a.submitted_at ?? '').localeCompare(b.submitted_at ?? '')
    || (BigInt(a.id) > BigInt(b.id) ? 1 : BigInt(a.id) < BigInt(b.id) ? -1 : 0))) {
    const state = row.state.toUpperCase()
    if (row.user?.id && !row.dismissed && ['CHANGES_REQUESTED', 'REQUEST_CHANGES', 'APPROVED'].includes(state)) {
      currentOpinion.set(row.user.id, row.id)
    }
  }
  for (const row of reviews ?? []) {
    const state = row.dismissed ? 'DISMISSED' : row.state.toUpperCase()
    if (['PENDING', 'REQUEST_REVIEW'].includes(state)) continue
    const unresolved = (state === 'CHANGES_REQUESTED' || state === 'REQUEST_CHANGES')
      && (!row.user?.id || currentOpinion.get(row.user.id) === row.id)
    add('review', row, row.user, state, undefined, unresolved)
  }
  for (const row of inlineComments ?? []) add('inline', row,
    row.user ?? observers.get(row.pull_request_review_id ?? ''),
    undefined, [row.path ?? null, row.line ?? row.position ?? null, row.resolver?.id ?? null])

  const addCheck = (kind: FeedbackCheck['kind'], key: unknown, value: string, checkId: string) => {
    const groupKey = kind + ':' + digest(key)
    const prior = evidence.checks[groupKey]
    if (!prior || BigInt(prior.id) < BigInt(checkId)) {
      evidence.checks[groupKey] = { id: checkId, kind, state: checkState(value) }
    }
  }
  for (const row of statuses ?? []) addCheck('status', [row.context, row.creator?.id ?? null], row.state ?? row.status ?? '', row.id)
  for (const row of checks ?? []) {
    if (row.head_sha === head) addCheck('check', [row.app?.id ?? null, row.name], row.conclusion ?? row.status, row.id)
  }
  for (const row of actions ?? []) {
    if ((row.head_sha ?? row.commit_sha) === head) addCheck('action', row.workflow_id, row.conclusion ?? row.status, row.id)
  }
  return evidence
}
