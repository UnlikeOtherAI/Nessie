import { createHash } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import type { Prisma, PrismaClient } from '@prisma/client'
import { channelInTeamWhere, enqueueQueueJob } from '@nessie/db'
import { verifyHmacSignature } from '@nessie/runtime'
import {
  WORKFLOW_REPOSITORY_TOPIC, WorkflowRepositoryEventSchema, FORGEJO_ACTION_EVENTS,
  forgejoTestRef, readRepositoryRotation, readRepositorySource, repositoryVerified,
  type RepositorySignal, type RepositorySource,
} from '@nessie/schemas'

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const id = (value: unknown): string | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value)
    : typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) ? value : undefined
const hash = (value: unknown): string | undefined =>
  typeof value === 'string' && /^[a-f0-9]{40,64}$/.test(value) ? value : undefined

// Event headers are unsigned. Require the matching object from the
// authenticated body before claiming the host delivered this signal.
const signalFor = (
  event: string, data: Record<string, unknown>, github: boolean,
): RepositorySignal | null | undefined => {
  const review = record(data.review)
  const comment = record(data.comment)
  switch (event) {
    case 'issue_comment':
    case 'pull_request_review_comment':
    case 'pull_request_comment':
      if (id(comment.id)) return 'comments'
      // v15 maps pull_request_review_comment to pull_request_comment
      // in the event header. Both forms carry a ReviewPayload.
      return !github && event !== 'issue_comment' && typeof review.type === 'string' ? 'reviews' : undefined
    case 'pull_request_approved':
    case 'pull_request_rejected':
    case 'pull_request_review':
    case 'pull_request_review_approved':
    case 'pull_request_review_rejected':
    case 'pull_request_review_comment_only':
      return (github ? event === 'pull_request_review' && id(review.id) && typeof review.state === 'string'
        : typeof review.type === 'string') ? 'reviews' : undefined
    case 'status':
      return hash(data.sha) && typeof data.state === 'string' && typeof data.context === 'string' ? 'checks' : undefined
    case 'check_run':
    case 'check_suite':
    case 'workflow_run':
      return github && hash(record(data[event]).head_sha) ? 'checks' : undefined
    default: return null
  }
}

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
  const action = !github && FORGEJO_ACTION_EVENTS.some(name => name === event)
  const run = action ? record(data.run) : null
  if (id(record((run ?? data).repository).id) !== source.repositoryId) return { error: 403 } as const
  if (run && 'action_run_' + String(data.action) !== event) return { error: 400 } as const
  const signal = run ? 'checks' : signalFor(event, data, github)
  const pull = record(data.pull_request)
  const issue = record(data.issue)
  const number = id(pull.number ?? (issue.pull_request || issue.pull_request_url ? issue.number : undefined)
    ?? (data.pull_request ? data.number : undefined))
  const sha = hash(run ? run.commit_sha : record(pull.head).sha ?? record(data[event]).head_sha
    ?? record(data.workflow_run).head_sha ?? data.sha ?? data.after)
  const probe = github ? event === 'ping' : event === 'push' || event === 'ping'
  if (!probe && signal === null && event !== 'pull_request') return { ignored: true } as const
  if (signal === 'comments' && !number) return { ignored: true } as const
  const known = signal === 'checks' ? sha === source.head : (Boolean(signal) || event === 'pull_request')
    && number === String(source.pr)
    && (!sha || sha === source.head) && (!pull.base || record(pull.base).ref === source.base)
  const item = id(run?.id ?? record(data.comment).id ?? record(data.review).id ?? record(data[event]).id ?? data.id)
  const fingerprint = createHash('sha256').update(raw).digest('hex')
  const pullAction = event === 'pull_request' && number && sha && record(pull.base).ref === source.base &&
    !data.comment && !data.review && id(pull.id)
  const workflowAction = pullAction && (data.action === 'opened' || data.action === 'review_requested') ? data.action
    : pullAction && (data.action === 'synchronize' || data.action === 'synchronized') ? 'synchronized'
      : signal === 'checks' && sha && (run || record(data[event]).status === 'completed' ||
        event === 'status' && ['success', 'failure', 'error'].includes(String(data.state))) ? 'checks_completed' : undefined
  return { delivery, event, signal, known, probe, fingerprint, ...(workflowAction ? { workflowAction } : {}), payload: {
    event, repositoryId: source.repositoryId, projectId: source.projectId, generation: source.generation,
    ...(number ? { number } : {}), ...(sha ? { sha } : {}), ...(item ? { item } : {}),
    fingerprint,
  } } as const
}

// Event and delivery headers are not signed. Only a challenge echoed in the
// authenticated body can prove this attempt, including a ping racing readback.
const challengeHook = (source: RepositorySource, triggerId: string, body: unknown) => {
  const data = record(body)
  if (source.provider === 'forgejo') {
    const prefix = forgejoTestRef(source.generation)
    if (typeof data.ref !== 'string' || !data.ref.startsWith(prefix)
      || !hash(data.after) || data.before !== data.after) return
    const suffix = data.ref.slice(prefix.length)
    if (!/^(?:[~^]0){64}$/.test(suffix)) return
    return id(BigInt('0b' + suffix.replaceAll('~0', '0').replaceAll('^0', '1')).toString())
  }
  const hook = record(data.hook)
  const expected = source.callbackOrigin + '/api/triggers/' + triggerId + '/webhook?attempt=' + source.generation
  if (source.callbackOrigin && record(hook.config).url === expected && id(data.hook_id) === id(hook.id)) {
    return id(hook.id)
  }
}

export const receiveRepositoryDelivery = async (
  prisma: PrismaClient, triggerId: string, source: RepositorySource, secret: string,
  headers: FastifyRequest['headers'], raw: Buffer | undefined, body: unknown, launchRevision?: string,
) => {
  // Authenticate outside the lock. The row may promote either key while
  // waiting, so decide which authority it has only from the locked state.
  const snapshot = readRepositoryRotation(secret)
  let authenticated = snapshot?.proposed ?? secret
  let event = decodeRepositoryDelivery(source, authenticated, headers, raw, body)
  if (snapshot && 'error' in event && event.error === 401) {
    authenticated = snapshot.confirmed
    event = decodeRepositoryDelivery(source, authenticated, headers, raw, body)
  }
  if ('error' in event || 'ignored' in event) return event
  return prisma.$transaction(async tx => {
    // Serialize with pause, rotation and simultaneous proofs. The secret that
    // authenticated these bytes must still be the one installed on this row.
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${triggerId}::uuid FOR UPDATE`
    const trigger = await tx.agentTrigger.findFirst({ where: {
      id: triggerId, type: 'webhook', signingSecret: { in: [secret, authenticated] }, retiredAt: null, scopeProjectId: source.projectId,
      agent: { deletedAt: null, visibility: 'team', OR: [{ teamId: source.teamId }, { teamId: null }] },
      targetChannel: { AND: [channelInTeamWhere(source.teamId, null)], projectId: source.projectId,
        archivedAt: null, deletedAt: null, project: { archivedAt: null, deletedAt: null } },
    } })
    const current = readRepositorySource(trigger?.config)
    if (!trigger?.agentId || !trigger.targetChannelId || !current
      || current.generation !== source.generation || current.teamId !== source.teamId
      || current.projectId !== source.projectId || current.provider !== source.provider || current.host !== source.host
      || current.head !== source.head || current.repositoryId !== source.repositoryId
      || !await tx.agentBinding.count({ where: { agentId: trigger.agentId, channelId: trigger.targetChannelId } })) {
      return { error: 409 } as const
    }
    const dedupeKey = 'repository:' + event.delivery
    const rotation = readRepositoryRotation(trigger.signingSecret!)
    const retiring = rotation && authenticated === rotation.confirmed
    const hookId = event.probe ? challengeHook(current, triggerId, body) : undefined
    const callbackId = current.pendingInstall?.target ?? current.callbackId
    // The fallback is only for a challenge to the confirmed sender in a
    // still-running reconnect. A committed readback has no retiring key.
    if (retiring && !(current.testing && current.pendingInstall?.action === 'connect'
      && (current.setupUntil ?? 0) > Date.now() && current.callbackId && current.hookId
      && hookId === current.hookId && callbackId === current.callbackId && rotation.target !== callbackId)) {
      return { error: 401 } as const
    }
    const challenge = Boolean(hookId && callbackId && !current.needsRepair
      && (current.pendingInstall || current.hookId === hookId)
      && (current.provider !== 'github' || callbackId === current.generation)
      && (!rotation || (retiring ? callbackId === current.callbackId : callbackId === rotation.target)))
    const prior = await tx.agentTriggerDelivery.findFirst({ where: { triggerId, OR: [
      { dedupeKey }, { payload: { path: ['fingerprint'], equals: event.fingerprint } },
    ] }, select: { id: true, dedupeKey: true, payload: true } })
    // A signed ping can arrive first under a wrong header. The same bytes
    // may complete this attempt once, but must never produce a second row.
    if (prior && !(challenge && current.testing && !current.proof
      && record(prior.payload).fingerprint === event.fingerprint
      && record(prior.payload).generation === current.generation)) return { dedupeKey: prior.dedupeKey, existing: true }
    if (launchRevision !== undefined && trigger.launchRevision !== launchRevision) return { error: 409 } as const
    if (current.testing ? trigger.status !== 'paused' || trigger.enabled
      : trigger.status !== 'active' || !trigger.enabled || !repositoryVerified(current)) return { error: 409 } as const
    const test = current.testing || event.probe
    if (current.testing && !await tx.task.count({ where: {
      id: current.ticketId, projectId: current.projectId, archivedAt: null,
    } })) return { error: 409 } as const
    if (prior) {
      await tx.agentTriggerDelivery.update({ where: { id: prior.id }, data: {
        source: current.provider + ':' + event.event, payload: { ...event.payload, test, proofTicketId: current.ticketId },
      } })
    } else {
      const receipt = await tx.agentTriggerDelivery.create({ data: {
        triggerId, dedupeKey, launchRevision: trigger.launchRevision,
        source: current.provider + ':' + event.event, payload: {
          ...event.payload, test,
          ...(current.testing && (event.known || challenge) ? { proofTicketId: current.ticketId } : {}),
        },
        status: test ? 'delivered' : 'pending', ...(test ? { deliveredAt: new Date() } : {}),
      } })
      if (!test && event.workflowAction && event.payload.sha) {
        const parsed = WorkflowRepositoryEventSchema.safeParse({
          triggerId, deliveryId: receipt.id, action: event.workflowAction, generation: current.generation,
          fingerprint: event.fingerprint, headSha: event.payload.sha,
          ...(event.payload.number ? { number: Number(event.payload.number) } : {}),
        })
        if (parsed.success) await enqueueQueueJob(tx, { topic: WORKFLOW_REPOSITORY_TOPIC,
          idempotencyKey: 'workflow-repo:' + receipt.id, payload: parsed.data })
      }
    }
    const proof = current.proof
    const count = current.observed.length
    if (current.testing && challenge && !current.proof) {
      current.proof = prior?.dedupeKey?.slice('repository:'.length) ?? event.delivery
      current.proofHookId = hookId
      current.proofCallbackId = callbackId
      current.proofGeneration = current.generation
    }
    if (current.testing && !retiring && event.known && event.signal && !current.observed.includes(event.signal)) {
      current.observed.push(event.signal)
    }
    if (current.proof !== proof || current.observed.length !== count) {
      await tx.agentTrigger.update({ where: { id: triggerId }, data: {
        config: { ...record(trigger.config), repositorySource: current } as Prisma.InputJsonValue,
      } })
    }
    return { dedupeKey: prior?.dedupeKey ?? dedupeKey, existing: Boolean(prior) }
  })
}
