import { readFile } from 'node:fs/promises'
import { Prisma, type DevThreadLink, type PrismaClient } from '@prisma/client'
import { safeFetch } from '@nessie/runtime'
import { z } from 'zod'
import { deliveryReceipt, invalidateReview, sha } from './ticket-work-delivery.js'
import { currentWriter, pullRequestMarker, readWriter, type TicketWriter } from './dev-ticket-writer.js'
import { digest, repositoryRoot, withPublisher, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'

export const publication = z.object({ sessionId: z.string().uuid(), head: sha,
  pullRequestUrl: z.string().url().max(1024).optional() }).strict()
// A writer can be released between a merged-head check and its retry. Accept
// the same evidence request, never a settlement decision, on the read-only path.
export const releasedPublication = publication.extend({ merged: z.literal(true).optional() })
type Publication = z.infer<typeof publication>
export class PublicationRejected extends Error {}
export class PublicationMissing extends Error {}
export class PublicationMarkerMissing extends Error {}
export class PublicationMismatch extends Error {}
class DiscoveryConflict extends Error {}
export type Request = (path: string, post?: Record<string, unknown>, policy?: {
  signal?: AbortSignal; onHeaders?: (headers: Headers) => void
}) => Promise<unknown>
const repository = z.object({ id: z.number().int().safe().positive(), full_name: z.string() })
const ref = z.object({ ref: z.string(), repo: repository })
const identity = z.object({ login: z.string() })
const number = z.number().int().positive().max(2147483647)
const pull = z.object({ number, html_url: z.string(), user: identity, body: z.string().nullable(), state: z.literal('open'),
  base: ref.extend({ sha: sha.optional() }), head: ref.extend({ sha }), merged: z.literal(false).optional(),
  draft: z.boolean().optional(), mergeable: z.boolean().nullish() })
const branch = z.object({ name: z.string(), commit: z.object({ id: sha.optional(), sha: sha.optional() }) })
const mismatch = () => new PublicationMismatch(
  'Repository, ticket, writer, branch or PR head changed. Read the original outcome.',
)

async function readPublisherJson(response: Response, limit: number) {
  const stream = response.body?.getReader()
  if (!stream) throw new Error('Repository response was empty')
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const next = await stream.read()
    if (next.done) break
    size += next.value.byteLength
    if (size > limit) {
      await stream.cancel()
      throw new Error('Repository response exceeded its read budget')
    }
    chunks.push(next.value)
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown
}

export async function publisher(admitted: TicketWorkspace, options?: { maxReadBytes: number }): Promise<Request> {
  const route = await withPublisher(admitted)
  const { host, provider } = route.repository
  const github = provider === 'github'
  if (github && host !== 'github.com') throw mismatch()
  const endpoint = github ? 'https://api.github.com' : 'https://' + host + '/api/v1'
  if (!route.publisherTokenFile || !route.ticketOrigin) throw new Error('A project publisher is required.')
  const token = await readFile(route.publisherTokenFile, 'utf8').catch(() => '')
  if (!token.trim()) throw new Error('Ticket publisher unavailable.')
  return async (path, post, policy) => {
    let status = 0
    try {
      const response = await safeFetch(endpoint + path, {
        headers: { Authorization: (github ? 'Bearer ' : 'token ') + token.trim(),
          'Content-Type': 'application/json', 'User-Agent': 'Nessie-Ticket-Publisher' },
        method: post ? 'POST' : 'GET', ...(post ? { body: JSON.stringify(post) } : {}),
        signal: AbortSignal.any([AbortSignal.timeout(12_000), ...(policy?.signal ? [policy.signal] : [])]),
      }, { credentialsPresent: true, redirectPolicy: 'none' })
      policy?.onHeaders?.(response.headers)
      if (response.ok) return options ? await readPublisherJson(response, options.maxReadBytes) : await response.json()
      status = response.status
      await response.body?.cancel()
    } catch { /* A transport error must never expose headers or a provider response. */ }
    if (post && [400, 401, 403, 404, 405, 413, 415, 422].includes(status)) throw new PublicationRejected()
    if (!post && status === 404 && /\/(?:pulls|branches)\//.test(path)) return null
    throw new Error('Ticket publisher could not confirm the host response.')
  }
}

export async function reconcilePull(writer: TicketWriter, route: TicketWorkspace, input: Publication,
  request: Request, claim: () => Promise<boolean>, rejected?: () => Promise<void>, withdrawing = false) {
  const repo = route.repository
  const github = repo.provider === 'github'
  const root = repositoryRoot(repo)
  const prefixOf = (name: string) => 'https://' + repo.host + '/' + name + (github ? '/pull/' : '/pulls/')
  const marker = pullRequestMarker(writer)
  const sameRepo = (value: z.infer<typeof repository>) => String(value.id) === repo.repositoryId
    && (github || value.full_name.toLowerCase() === repo.repository.toLowerCase())
  // Forgejo 15 routes both /branches/* and /pulls/{base}/* through a wildcard.
  // Preserve path separators so proxies never have to forward encoded slashes.
  const headPath = github ? encodeURIComponent(writer.branch) : writer.branch.split('/').map(encodeURIComponent).join('/')
  const checkBranch = async () => {
    const found = await request(root + '/branches/' + headPath)
    if (found === null) {
      throw new Error('The ticket’s branch ' + writer.branch + ' is not on the repository host. Have the session push its '
        + 'work to exactly that branch. A pull request from another branch cannot be linked to the ticket.')
    }
    const tip = branch.parse(found)
    const pushed = github ? tip.commit.sha : tip.commit.id
    if (tip.name !== writer.branch || !pushed) throw mismatch()
    if (pushed !== input.head) {
      throw new Error('The pushed commit changed. The ticket’s branch is at ' + pushed + ' on the repository host, not at '
        + input.head + '. Read what the session pushed since, then use that commit.')
    }
  }
  if (identity.parse(await request('/user')).login !== repo.publisher) throw mismatch()
  const live = repository.parse(await request(root))
  if (!sameRepo(live)) throw mismatch()
  // The ticket keeps the name its webhook was connected under. The host may answer with a newer one.
  const matchesUrl = (url: string, n: number) => [repo.repository, live.full_name]
    .some(name => url.toLowerCase() === prefixOf(name).toLowerCase() + n)
  const url = input.pullRequestUrl
  const expected = url ? number.safeParse(Number(url.slice(url.lastIndexOf('/') + 1))).data : undefined
  if (url && (!expected || !matchesUrl(url, expected)
    || writer.prNumber && writer.prNumber !== expected)) throw mismatch()
  if (!withdrawing) await checkBranch()
  const find = async () => {
    const candidate = z.object({ number, head: z.object({ ref: z.string(), repo: repository.nullable() }) })
    if (!github) {
      // Forgejo repoGetPullRequestByBaseHead. Only a confirmed 404 means no PR.
      const result = await request(root + '/pulls/' + encodeURIComponent(repo.base) + '/' + headPath)
      if (result === null) return undefined
      const row = candidate.parse(result)
      if (row.head.ref !== writer.branch) throw mismatch()
      return row.head.repo && sameRepo(row.head.repo) ? row.number : undefined
    }
    const pulls = new Set<number>()
    for (let page = 1; ; page++) {
      const query = new URLSearchParams({ state: 'all', page: String(page), per_page: '100',
        head: live.full_name.split('/')[0] + ':' + writer.branch })
      const rows = z.array(candidate).parse(await request(root + '/pulls?' + query.toString()))
      for (const row of rows) if (row.head.ref === writer.branch && row.head.repo && sameRepo(row.head.repo)) {
        if (pulls.has(row.number)) throw mismatch()
        pulls.add(row.number)
      }
      if (pulls.size > 1) throw mismatch()
      if (rows.length < 100) return [...pulls][0]
    }
  }
  let selected = writer.prNumber ?? expected ?? await find()
  if (!selected && !writer.prAttemptAt && await claim()) {
    // Commit the one-shot claim before the network write. A lost reply is never a reason to POST again.
    const title = (repo.draft && !github ? 'WIP: ' : '') + 'Ticket ' + writer.taskId
    let refused = false
    await request(root + '/pulls', { title, head: writer.branch, base: repo.base, ...(github ? { draft: repo.draft } : {}),
      body: route.ticketOrigin + '/api/v1/tasks/' + writer.taskId + '\n\n' + marker })
      .catch(error => { refused = error instanceof PublicationRejected })
    if (refused) {
      // A definitive HTTP rejection survives a subsequent lookup outage.
      await rejected?.()
    }
    selected = await find()
    if (!selected && refused) throw new PublicationRejected('The repository host refused publication.')
  }
  if (!selected) throw new PublicationMissing('PR outcome unresolved. Retry the original publication after the host catches up.')
  const value = pull.parse(await request(root + '/pulls/' + selected))
  if (value.number !== selected || !matchesUrl(value.html_url, selected) || value.user.login !== repo.publisher
    || !sameRepo(value.base.repo) || !sameRepo(value.head.repo)
    || value.base.ref !== repo.base || value.head.ref !== writer.branch
    || !withdrawing && value.head.sha !== input.head) throw mismatch()
  if (!value.body?.split(/\r?\n/).includes(marker)) {
    // An isolated session cannot open or edit a pull request. A stock one can, so tell it what is missing.
    if (route.isolation !== 'stock') throw mismatch()
    throw new PublicationMarkerMissing('Pull request ' + selected + ' is on this ticket’s branch, but its description '
      + 'lacks the line that ties it to the ticket. Have the session add this line on its own, then publish again: '
      + marker)
  }
  if (!withdrawing) await checkBranch()
  // The state goes back too, so the agent does not have to look the pull request up elsewhere.
  return { number: selected, head: value.head.sha, pullRequestUrl: prefixOf(repo.repository) + selected,
    state: value.state, draft: value.draft ?? false, base: value.base.sha,
    conflicts: value.mergeable == null ? 'unknown' : value.mergeable ? 'clear' : 'present' }
}

export async function publishTicket(db: PrismaClient, writer: TicketWriter, link: DevThreadLink, input: Publication,
  routes: WorkspaceReader, revalidate: () => Promise<void>, host = publisher, working = false) {
  const route = await currentWriter(db, writer, link, routes)
  // A stock session opens its pull request itself and runs reviews and tests until the merge, so it is seldom idle.
  // Linking what it opened is safe meanwhile. Nessie opens one only for a finished turn.
  if (working && route.isolation !== 'stock') throw new Error('Wait for the writer to finish.')
  return publishVerifiedBranch(db, writer, input, route, revalidate, host,
    tx => currentWriter(tx, writer, link, routes, true), !working).catch(error => {
    if (!working || !(error instanceof PublicationMissing)) throw error
    throw new Error('The session is still working and has no pull request yet. Have it open one from its branch, '
      + 'or publish again when its turn has finished.')
  })
}

/** Publication is idempotent per admitted writer. Recheck the assignment
 * under the existing ticket lock before both the claim and the commit. */
export async function publishVerifiedBranch(db: PrismaClient, writer: TicketWriter, input: Publication,
  admitted: TicketWorkspace, revalidate: () => Promise<void>, host: typeof publisher,
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>, open = true) {
  const route = await withPublisher(admitted)
  const check = async (tx: Prisma.TransactionClient) => {
    await lock(tx)
    const live = await readWriter(tx, writer.id)
    const select = { pullRequestUrl: true, deliveryReceipt: true } as const
    const work = writer.workUnitId
      ? await tx.workUnit.findUniqueOrThrow({ where: { id: writer.workUnitId, generation: writer.generation }, select })
      : await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId }, select })
    if (!live || live.workUnitId !== (writer.workUnitId ?? null) || live.pendingTurn
      || live.prNumber !== writer.prNumber || live.prHead !== writer.prHead
      || !writer.prNumber && work.pullRequestUrl) throw mismatch()
    return work
  }
  const result = await reconcilePull(writer, route, input, await host(route), async () => {
    if (!open) return false
    await revalidate()
    return db.$transaction(async tx => {
      await check(tx)
      return await tx.$executeRaw`UPDATE dev_ticket_writers SET pr_attempt_at = now(),
        publication = ${JSON.stringify({ phase: 'posting', head: input.head })}::jsonb
        WHERE id = ${writer.id}::uuid AND pr_attempt_at IS NULL AND released_at IS NULL
        AND withdrawn_at IS NULL AND pending_turn IS NULL
        AND NOT EXISTS (SELECT 1 FROM dev_ticket_writers prior WHERE prior.task_id = ${writer.taskId}::uuid
          AND prior.work_unit_id IS NOT DISTINCT FROM ${writer.workUnitId ?? null}::uuid
          AND prior.id <> ${writer.id}::uuid AND prior.pr_attempt_at IS NOT NULL AND prior.pr_number IS NULL)` === 1
    })
  }, async () => {
    await db.$executeRaw`UPDATE dev_ticket_writers SET publication = NULL, pr_attempt_at = NULL
      WHERE id = ${writer.id}::uuid AND pr_number IS NULL AND publication->>'head' = ${input.head}`
  })
  await revalidate()
  await db.$transaction(async tx => {
    const work = await check(tx)
    if (work.pullRequestUrl && work.pullRequestUrl !== result.pullRequestUrl) throw mismatch()
    if (await tx.$executeRaw`UPDATE dev_ticket_writers SET publication = NULL, pr_head = ${result.head}, pr_number = ${result.number}
      WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL AND pending_turn IS NULL` !== 1) {
      throw mismatch()
    }
    const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
    if (writer.prHead !== result.head) invalidateReview(receipt)
    const data = { pullRequestUrl: result.pullRequestUrl, lastPrState: 'OPEN', prSeenAt: new Date(),
      lastChecks: Prisma.DbNull, deliveryReceipt: receipt }
    if (writer.workUnitId) {
      await tx.workUnit.update({ where: { id: writer.workUnitId, generation: writer.generation }, data })
    } else await tx.agentTicketWork.update({ where: { id: writer.workId }, data })
  })
  return result
}


export async function latestTicketWriter(db: Prisma.TransactionClient, taskId: string,
  generation: number, target: string) {
  const [previous] = await db.$queryRaw<{ id: string }[]>`
    SELECT id FROM dev_ticket_writers
    WHERE task_id = ${taskId}::uuid AND generation = ${generation} AND session_id IS NOT NULL AND NOT no_work
      AND (work_unit_id IS NULL OR branch = ${target})
    ORDER BY created_at DESC, id LIMIT 1`
  return previous ? readWriter(db, previous.id) : undefined
}

type StockPullDiscovery =
  | { kind: 'found'; receipt: Awaited<ReturnType<typeof reconcilePull>> }
  | { kind: 'none' }
  | { kind: 'ineligible'; error: Error }

const runAtomic = <T>(db: PrismaClient | Prisma.TransactionClient, fn: (tx: Prisma.TransactionClient) => Promise<T>) =>
  '$transaction' in db && typeof db.$transaction === 'function' ? db.$transaction(fn) : fn(db)

async function discoverStockPull(writer: TicketWriter, route: TicketWorkspace,
  host = publisher): Promise<StockPullDiscovery> {
  if (route.isolation !== 'stock' || writer.prNumber || writer.prHead || writer.prAttemptAt || writer.publication) {
    return { kind: 'none' }
  }
  const published = host === publisher ? await withPublisher(route) : route
  if (host === publisher && (!published.publisherTokenFile || !published.ticketOrigin)) return { kind: 'none' }
  const request = await host(published)
  const repo = published.repository
  const github = repo.provider === 'github'
  const root = repositoryRoot(repo)
  const headPath = github
    ? encodeURIComponent(writer.branch) : writer.branch.split('/').map(encodeURIComponent).join('/')
  const found = await request(root + '/branches/' + headPath)
  if (found === null) return { kind: 'none' }
  let pushed: string | undefined
  try {
    const tip = branch.parse(found)
    pushed = github ? tip.commit.sha : tip.commit.id
    if (tip.name !== writer.branch || !pushed) return { kind: 'ineligible', error: mismatch() }
  } catch (error) {
    return { kind: 'ineligible', error: error instanceof Error ? error : mismatch() }
  }
  try {
    const receipt = await reconcilePull(writer, published, { sessionId: writer.id, head: pushed },
      request, async () => false)
    return { kind: 'found', receipt }
  } catch (error) {
    if (error instanceof PublicationMissing) return { kind: 'none' }
    if (error instanceof PublicationMarkerMissing || error instanceof PublicationMismatch
      || error instanceof z.ZodError) {
      return { kind: 'ineligible', error }
    }
    throw error
  }
}

async function recordDiscoveredStockPull(tx: Prisma.TransactionClient, writer: TicketWriter,
  receipt: { number: number; head: string; pullRequestUrl: string }): Promise<void> {
  // Lock task -> agent_ticket_work (-> workflow_work_units), matching lockWriterFence order.
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${writer.taskId}::uuid FOR SHARE`
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${writer.workId}::uuid FOR NO KEY UPDATE`
  if (writer.workUnitId) {
    await tx.$queryRaw`SELECT id FROM workflow_work_units WHERE id = ${writer.workUnitId}::uuid FOR NO KEY UPDATE`
  }
  const select = { pullRequestUrl: true, deliveryReceipt: true } as const
  const work = writer.workUnitId
    ? await tx.workUnit.findFirst({ where: { id: writer.workUnitId, generation: writer.generation }, select })
    : await tx.agentTicketWork.findFirst({
      where: {
        id: writer.workId, taskId: writer.taskId, organizationId: writer.organizationId,
        projectId: writer.projectId, status: 'active', endedAt: null,
        task: { startGeneration: writer.generation },
      },
      select,
    })
  if (work?.pullRequestUrl && work.pullRequestUrl !== receipt.pullRequestUrl) throw new DiscoveryConflict()
  const updated = await tx.$executeRaw`UPDATE dev_ticket_writers
    SET pr_number = ${receipt.number}, pr_head = ${receipt.head}
    WHERE id = ${writer.id}::uuid AND withdrawn_at IS NOT NULL AND pr_number IS NULL
      AND pr_attempt_at IS NULL AND publication IS NULL`
  if (updated !== 1) {
    const live = await readWriter(tx, writer.id)
    if (!live || live.prNumber !== receipt.number || live.prHead !== receipt.head) throw new DiscoveryConflict()
  }
  if (work && !work.pullRequestUrl) {
    const parsed = deliveryReceipt.parse(work.deliveryReceipt ?? {})
    invalidateReview(parsed)
    const data = { pullRequestUrl: receipt.pullRequestUrl, lastPrState: 'OPEN', prSeenAt: new Date(),
      lastChecks: Prisma.DbNull, deliveryReceipt: parsed }
    const changed = writer.workUnitId
      ? await tx.workUnit.updateMany({
        where: { id: writer.workUnitId, generation: writer.generation, pullRequestUrl: null }, data,
      })
      : await tx.agentTicketWork.updateMany({
        where: {
          id: writer.workId, taskId: writer.taskId, organizationId: writer.organizationId,
          projectId: writer.projectId, status: 'active', endedAt: null, pullRequestUrl: null,
          task: { startGeneration: writer.generation },
        },
        data,
      })
    if (changed.count !== 1) throw new DiscoveryConflict()
  }
}

/** A stock session opens its PR itself and may archive before dev_thread_publish runs.
 * Discover and record that verified, marker-bearing open PR via read-only GETs so
 * replacement launches preserve the marker and can transfer across Computers. */
export async function discoverAndRecordStockPull(db: PrismaClient, route: TicketWorkspace,
  writer: TicketWriter, workId: string, target: string, host = publisher) {
  const sameMachine = writer.machineId === route.machineId
  const sameScope = !!writer.releasedAt && !!writer.withdrawnAt && writer.workId === workId
    && writer.teamId === route.teamId && writer.organizationId === route.organizationId
    && writer.projectId === route.projectId && writer.branch === target
    && digest(writer.intent.repository) === digest(route.repository)
  if (!sameScope || writer.prNumber || writer.prHead || writer.prAttemptAt || writer.publication
    || route.isolation !== 'stock') return null
  const outcome = await discoverStockPull(writer, route, host)
  if (outcome.kind === 'none') return null
  if (outcome.kind === 'ineligible') {
    if (sameMachine) return null
    throw outcome.error
  }
  try {
    await runAtomic(db, tx => recordDiscoveredStockPull(tx, writer, outcome.receipt))
  } catch (error) {
    if (error instanceof DiscoveryConflict) {
      if (sameMachine) return null
      throw mismatch()
    }
    throw error
  }
  return { from: writer.id, marker: writer.intent.transfer?.marker ?? writer.id,
    head: outcome.receipt.head, number: outcome.receipt.number }
}

/** Only an acknowledged, released writer can hand off a branch. The new Computer must
 * already have this exact commit. T3 checks the base object before it starts work. */
export async function verifiedTransfer(db: PrismaClient, route: TicketWorkspace, taskId: string,
  workId: string, generation: number, target: string, host = publisher,
  options?: { skipStockDiscovery?: boolean }) {
  const writer = await latestTicketWriter(db, taskId, generation, target)
  if (!writer) return undefined
  if (!options?.skipStockDiscovery && !writer.prNumber) {
    const discovered = await discoverAndRecordStockPull(db, route, writer, workId, target, host)
    if (discovered) return discovered
  }
  // On the same Computer there is only something to hand over once a pull request exists.
  if (writer.machineId === route.machineId && !(writer.releasedAt && writer.prNumber)) return undefined
  if (!writer.releasedAt || writer.workId !== workId || writer.teamId !== route.teamId
    || writer.organizationId !== route.organizationId || writer.projectId !== route.projectId
    || writer.branch !== target || !writer.prNumber || !writer.prHead
    || digest(writer.intent.repository) !== digest(route.repository)) throw mismatch()
  const receipt = await reconcilePull(writer, route, { sessionId: writer.id, head: writer.prHead },
    await host(route), async () => false)
  return { from: writer.id, marker: writer.intent.transfer?.marker ?? writer.id,
    head: receipt.head, number: receipt.number }
}

/** Withdrawal never issues a POST. A missing response after dispatch is not proof of refusal. */
export async function reconcilePublication(db: PrismaClient | Prisma.TransactionClient, writer: TicketWriter,
  routes: WorkspaceReader, host = publisher) {
  if (writer.prNumber) return true
  const expected = writer.intent.repository
  if (!writer.prAttemptAt) {
    if (writer.publication) return true
    try {
      const matching = (await routes(writer)).filter(r => r.isolation === 'stock'
        && r.machineId === writer.machineId && r.environmentId === writer.intent.environmentId
        && r.repository.provider === expected.provider && r.repository.host === expected.host
        && r.repository.repositoryId === expected.repositoryId
        && r.repository.repository.toLowerCase() === expected.repository.toLowerCase())
      const stock = (await Promise.all(matching.map(withPublisher))).find(r => r.publisherTokenFile)
      if (!stock) return true
      const outcome = await discoverStockPull(writer, { ...stock, repository: expected }, host)
      if (outcome.kind === 'found') {
        await runAtomic(db, tx => recordDiscoveredStockPull(tx, writer, outcome.receipt))
      }
    } catch { /* Best-effort self-opened PR backfill must never hold an archived Computer reserved. */ }
    return true
  }
  const matching = (await routes(writer)).filter(({ repository: r }) => r.provider === expected.provider
    && r.host === expected.host && r.repositoryId === expected.repositoryId
    && r.repository.toLowerCase() === expected.repository.toLowerCase())
  const route = (await Promise.all(matching.map(withPublisher))).find(r => r.publisherTokenFile)
  // Keep an unresolved POST as a durable publication barrier if this project
  // has lost its publisher. It cannot keep an archived Computer reserved.
  if (!route || !writer.publication) return true
  const input = { sessionId: writer.id, head: writer.publication.head }
  const result = await reconcilePull(writer, { ...route, repository: expected }, input, await host(route),
    async () => false, undefined, true)
    .catch(error => {
      if (error instanceof PublicationMissing) return null
      throw error
    })
  if (!result) return !!await db.$executeRaw`UPDATE dev_ticket_writers SET pr_attempt_at = NULL, publication = NULL
    WHERE id = ${writer.id}::uuid AND withdrawn_at IS NOT NULL AND pr_number IS NULL
    AND publication->>'head' = ${input.head}`
  return !!await db.$executeRaw`UPDATE dev_ticket_writers SET pr_number = ${result.number},
    pr_head = ${result.head}, publication = NULL WHERE id = ${writer.id}::uuid
    AND withdrawn_at IS NOT NULL AND publication->>'head' = ${input.head}`
}
