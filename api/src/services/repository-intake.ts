import type { FastifyRequest } from 'fastify'
import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { verifyHmacSignature } from '@nessie/runtime'
import { readRepositorySource, repositoryVerified, type RepositorySignal, type RepositorySource } from '@nessie/schemas'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const id = (value: unknown): string | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value)
    : typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : undefined
const hash = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[a-f0-9]{40,64}$/.test(value) ? value : undefined

const signals = new Map<string, RepositorySignal>([
  ['issue_comment', 'comments'], ['pull_request_comment', 'comments'], ['pull_request_review_comment', 'comments'],
  ['pull_request_approved', 'reviews'], ['pull_request_rejected', 'reviews'],
  ['workflow_run_failure', 'checks'], ['workflow_run_success', 'checks'],
  ['workflow_run_cancelled', 'checks'], ['workflow_run_skipped', 'checks'],
  ['pull_request_review', 'reviews'], ['pull_request_review_approved', 'reviews'],
  ['pull_request_review_rejected', 'reviews'], ['pull_request_review_comment_only', 'reviews'],
  ['status', 'checks'], ['check_run', 'checks'], ['check_suite', 'checks'], ['workflow_run', 'checks'],
])

// Never pass repository text, URLs or the original body on to a run or to history.
export const decodeRepositoryDelivery = (
  source: RepositorySource, secret: string, headers: FastifyRequest['headers'], raw: Buffer | undefined, body: unknown,
) => {
  const github = source.provider === 'github'
  const header = (name: string) => typeof headers[name] === 'string' ? headers[name] : undefined
  const signature = github ? header('x-hub-signature-256')
    : header('x-forgejo-signature') ?? header('x-gitea-signature')
  if (!raw || !signature || !(github ? /^sha256=[\da-f]{64}$/i : /^[\da-f]{64}$/i).test(signature)
    || !verifyHmacSignature({ encoding: 'hex', payload: raw, secret, signature, ...(github ? { prefix: 'sha256=' } : {}) })) {
    return { error: 401 } as const
  }
  const field = (key: string) => github ? header('x-github-' + key)
    : header('x-forgejo-' + key) ?? header('x-gitea-' + key)
  const delivery = field('delivery')
  const event = field('event')
  if (!delivery || !/^[a-zA-Z0-9_-]{1,128}$/.test(delivery) || !event) return { error: 400 } as const
  const data = record(body)
  if (id(record(data.repository).id) !== source.repositoryId) return { error: 403 } as const
  const signal = !github && event === 'pull_request_comment' && data.review ? 'reviews' : signals.get(event)
  const pull = record(data.pull_request)
  const issue = record(data.issue)
  const number = id(pull.number ?? (issue.pull_request || issue.pull_request_url ? issue.number : undefined)
    ?? (data.pull_request ? data.number : undefined))
  const sha = hash(record(pull.head).sha ?? record(data[event]).head_sha
    ?? record(data.workflow_run).head_sha ?? data.sha ?? data.after)
  const probe = github ? event === 'ping' : event === 'push' || event === 'ping'
  if (!probe && !signal && event !== 'pull_request') return { ignored: true } as const
  if (signal === 'comments' && !number) return { ignored: true } as const
  const known = signal === 'checks' ? sha === source.head : number === String(source.pr)
    && (!sha || sha === source.head) && (!pull.base || record(pull.base).ref === source.base)
  const item = id(record(data.comment).id ?? record(data.review).id ?? record(data[event]).id ?? data.id)
  return { delivery, event, signal, known, probe, payload: {
    event, repositoryId: source.repositoryId, projectId: source.projectId, generation: source.generation,
    ...(number ? { number } : {}), ...(sha ? { sha } : {}), ...(item ? { item } : {}),
    ...(source.testing && (known || probe) ? { proofTicketId: source.ticketId } : {}),
  } } as const
}

export const receiveRepositoryDelivery = async (
  prisma: PrismaClient, triggerId: string, source: RepositorySource, secret: string,
  headers: FastifyRequest['headers'], raw: Buffer | undefined, body: unknown,
) => {
  const event = decodeRepositoryDelivery(source, secret, headers, raw, body)
  if ('error' in event || 'ignored' in event) return event
  return prisma.$transaction(async tx => {
    // Serialize with pause, rotation and simultaneous proofs. The secret that
    // authenticated these bytes must still be the one installed on this row.
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR UPDATE`
    const trigger = await tx.agentTrigger.findFirst({ where: {
      id: triggerId, type: 'webhook', signingSecret: secret, retiredAt: null, scopeProjectId: source.projectId,
      agent: { OR: [{ teamId: source.teamId }, { teamId: null }] },
      targetChannel: { AND: [channelInTeamWhere(source.teamId)], projectId: source.projectId,
        archivedAt: null, deletedAt: null, project: { archivedAt: null, deletedAt: null } },
    } })
    const current = readRepositorySource(trigger?.config)
    if (!trigger?.agentId || !trigger.targetChannelId || !current || current.generation !== source.generation
      || current.head !== source.head || current.repositoryId !== source.repositoryId
      || !await tx.agentBinding.count({ where: { agentId: trigger.agentId, channelId: trigger.targetChannelId } })) {
      return { error: 409 } as const
    }
    const dedupeKey = 'repository:' + event.delivery
    if (await tx.agentTriggerDelivery.count({ where: { triggerId, dedupeKey } })) {
      return { dedupeKey, existing: true }
    }
    if (current.testing ? trigger.status !== 'paused' || trigger.enabled
      : trigger.status !== 'active' || !trigger.enabled || !repositoryVerified(current)) return { error: 409 } as const
    const test = current.testing || event.probe
    if (current.testing && !await tx.task.count({ where: {
      id: current.ticketId, projectId: current.projectId, archivedAt: null,
    } })) return { error: 409 } as const
    await tx.agentTriggerDelivery.create({ data: {
      triggerId, dedupeKey, launchRevision: trigger.launchRevision,
      source: current.provider + ':' + event.event, payload: { ...event.payload, test },
      status: test ? 'delivered' : 'pending', ...(test ? { deliveredAt: new Date() } : {}),
    } })
    const proof = current.proof
    const count = current.observed.length
    if (current.testing && (event.known || event.probe)) current.proof ??= event.delivery
    if (event.known && event.signal && !current.observed.includes(event.signal)) current.observed.push(event.signal)
    if (current.proof !== proof || current.observed.length !== count) {
      await tx.agentTrigger.update({ where: { id: triggerId }, data: {
        config: { ...record(trigger.config), repositorySource: current } as Prisma.InputJsonValue,
      } })
    }
    return { dedupeKey, existing: false }
  })
}
