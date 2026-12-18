import { createHash, publicEncrypt, randomBytes, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { createAgentTrigger, isAgentAccessibleToActor, repositoryDestinationLive } from '@nessie/team-admin'
import {
  buildEntityPath, EXECUTOR_MCP_CALL_TIMEOUT_MS, REPOSITORY_SIGNALS, readRepositoryRotation,
  readRepositorySource, repositoryVerified, RepositorySetupSchema,
  type RepositoryReply, type RepositorySetup, type RepositorySource, type ScheduledTriggerLaunchOrigin,
} from '@nessie/schemas'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import type { RepositoryComputer } from '../repository-computer.js'
import { formatTriggerMarkdownLink } from './tool-output.js'
import { projectTicketFor } from './ticket-context.js'
import { captureChatTriggerOrigin } from './own-trigger-scope.js'
import { assertProjectOperatorCall, requireModifiableProject } from './project-operator.js'
import { buildVisibleChannelWhere, requireOrganizationAdminMember, resolveActingMember, type ActingMember } from './access.js'

const remedies = {
  offline: 'Ask the Computer owner to reconnect, enable nessie-repository in Local apps, grant the agent access and select that Computer. Use the owner’s live project conversation.',
  rights: 'Ask a repository administrator for webhook read and write access on this repository, then reconnect.',
  missingCli: 'Install GitHub CLI (gh) on the selected Computer and make it available to the local app, then reconnect.',
  signIn: 'Sign in again with gh auth login on the selected Computer, then reconnect.',
  repository: 'Confirm the exact host and owner/name with the Computer owner and allow that repository in the local app.',
  pr: 'Choose a readable pull request in this repository and check its base.',
  conflict: 'Check the saved repository, target and hook URL. Resolve duplicate matching hooks with the repository administrator. Use repair only for this sender.',
  reconciling: 'Pending reconciliation. Repeat connect after the write deadline.',
  uncertain: 'No write was confirmed. Repeat connect after 90 seconds to check both ends. If the signed test is missing, repair this sender.',
}
const remedy = (setup: RepositorySetup, reason: keyof typeof remedies) =>
  reason === 'signIn' && setup.provider === 'forgejo'
    ? 'Use fj auth add-token --host ' + setup.host + ' on the selected Computer. Supply a Forgejo application token with repository webhook access privately over stdin. OAuth logins cannot be refreshed by this app.'
    : remedies[reason]

export const repositoryStatus = (source: RepositorySource) => [
  source.host + '/' + source.repository + ' #' + source.pr,
  '[Verification ticket](' + buildEntityPath('ticket', { projectId: source.projectId, id: source.ticketId }) + ').',
  source.needsRepair ? 'Sender needs repair. Ask the CTO to repair it before verification.' : repositoryVerified(source) ? 'Signed delivery verified.' : 'Signed test pending. Check delivery history before enabling.',
  'Receives pull request events across this repository. The selected PR is for verification only.',
  'Setup account ' + source.actor + ', base ' + JSON.stringify(source.base) + '.',
  'Readable at setup: ' + (source.readable.join(', ') || 'none') + '.',
  'Subscribed: ' + (source.subscribed.join(', ') || 'none') + '.',
  'Observed for this PR: ' + (source.observed.join(', ') || 'none') + '.',
  'Poll until observed: ' + (REPOSITORY_SIGNALS.filter(signal => !source.observed.includes(signal)).join(', ') || 'none') + '.',
  'Current status unverified. Background reads need a separate scoped connection. Enabled receipts wait for routing, including while the Computer is offline.',
].join(' ')

type Scope = {
  projectId: string; teamId: string; agentId: string; targetChannelId: string
  launchOrigin: ScheduledTriggerLaunchOrigin; name?: string
}
type Identity = Extract<RepositoryReply, { kind: 'inspected' }>['identity']

const lock = async (tx: Prisma.TransactionClient, key: string) => {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${key}, 0))`
}

// A pause on an already paused row can share both the timestamp and the
// launch revision with setup. Compare PostgreSQL row versions instead.
const lockedVersion = async (tx: Prisma.TransactionClient, id: string) => {
  const [row] = await tx.$queryRaw<{ version: string }[]>`
    SELECT xmin::text AS version FROM agent_triggers WHERE id = ${id}::uuid FOR UPDATE`
  return row?.version
}

// Markers outside this bounded history require operator review.
const issuedCallbacks = (source: RepositorySource | null, latest: string) => {
  const markers = new Set([...(source?.recoveryIds ?? []), ...(source?.pendingInstall?.interrupted ?? []),
    source?.callbackId, source?.pendingInstall?.target].filter((id): id is string => Boolean(id)))
  markers.delete(latest)
  return [...markers, latest].slice(-16)
}

// Both providers and all three actions use this transition:
// 1. Never replace a live write reservation. Failures leave it untouched.
// 2. After lease + commit grace, read the host before selecting a key or
//    callback. A stale read cannot supersede a concurrent setup or deletion.
// 3. Repair may change the proof and replace an invalid owned sender.
// 4. Only the observed callback selects the confirmed key. Reserve at most
//    one proposal for the next dispatch and start with no proof.
const reconcile = async (
  db: PrismaClient, scope: Scope, setup: RepositorySetup, identity: Identity, generation: string, origin: string,
  computer: RepositoryComputer, signal?: AbortSignal,
) => {
  const { projectId, teamId, agentId, targetChannelId } = scope
  const { host, repository, provider, pr, ticketId } = setup
  const key = 'repository:' + createHash('sha256').update(JSON.stringify([
    teamId, projectId, provider, host, identity.repositoryId,
  ])).digest('hex')
  const snapshot = await db.agentTrigger.findUnique({ where: { managedSourceKey: key } })
  const previous = readRepositorySource(snapshot?.config)
  const action = setup.action
  let hook: Extract<RepositoryReply, { kind: 'observed' }>['hook'] = null
  if (snapshot) {
    if (!previous || previous.repositoryId !== identity.repositoryId || previous.projectId !== projectId
      || previous.teamId !== teamId || snapshot.retiredAt || snapshot.agentId !== agentId
      || snapshot.targetChannelId !== targetChannelId || snapshot.scopeProjectId !== projectId
      || !snapshot.signingSecret || previous.callbackOrigin && previous.callbackOrigin !== origin) {
      throw new Error(remedies.conflict)
    }
    const pending = previous.pendingInstall
    const deadline = pending?.reconcileUntil ?? (previous.setupUntil ? previous.setupUntil + 30_000 : 0)
    if (deadline > Date.now()) return { message: 'Setup is in progress. Pending reconciliation. Retry after '
      + new Date(deadline).toISOString() + '. ' + formatTriggerMarkdownLink({ name: 'Delivery history', id: snapshot.id }) }
    if (action !== 'repair' && (previous.ticketId !== ticketId || previous.pr !== pr || previous.base !== identity.base)) {
      throw new Error('Use repair with a live ticket and pull request in this project.')
    }
    const interrupted = previous.recoveryIds ?? pending?.interrupted
    const readback = await computer({ setup, attemptId: generation, readback: {
      actor: identity.actor, repositoryId: identity.repositoryId, triggerId: snapshot.id,
      ...(previous.hookId ? { hookId: previous.hookId } : {}),
      ...(previous.callbackId ? { callbackId: previous.callbackId } : {}),
      plan: { action, target: pending?.target ?? previous.callbackId ?? generation,
        ...(interrupted ? { interrupted } : {}) },
    } }, signal).catch(() => {
      signal?.throwIfAborted()
      return { kind: 'refused', reason: 'offline' } as const
    })
    if (readback.kind !== 'observed') {
      return { message: remedy(setup, readback.kind === 'refused' ? readback.reason : 'uncertain') }
    }
    hook = readback.hook
  } else if (action !== 'connect') throw new Error('Connect this repository before repairing or rotating it.')
  return db.$transaction(async tx => {
    await lock(tx, key)
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE managed_source_key = ${key} FOR UPDATE`
    const existing = await tx.agentTrigger.findUnique({ where: { managedSourceKey: key } })
    if (snapshot?.id !== existing?.id || snapshot?.launchRevision !== existing?.launchRevision) {
      throw new Error('The trigger changed during readback. Repeat setup.')
    }
    // A worker timeout does not mean the Computer finished. Never race
    // an outstanding command, even when the caller has already returned.
    if (previous?.pendingInstall) {
      const command = await tx.executorCommand.findUnique({ where: { id: previous.generation },
        select: { state: true, payloadExpiresAt: true } })
      if (command && command.state !== 'result_acknowledged') {
        if (!command.payloadExpiresAt || command.payloadExpiresAt.getTime() > Date.now()) {
          throw new Error('The previous Computer command is still running. Retry after it finishes.')
        }
        // An interrupted worker may have died before the command waiter
        // recorded expiry. A late acknowledgement can still supersede it.
        if (command.state !== 'unknown_outcome') {
          await lock(tx, 'executor-command:' + previous.generation)
          await tx.executorCommand.updateMany({ where: {
            id: previous.generation, state: { in: ['leased', 'accepted', 'started'] },
          }, data: { state: 'unknown_outcome' } })
        }
      }
    }
    const rotation = existing?.signingSecret ? readRepositoryRotation(existing.signingSecret) : null
    const confirmed = rotation ? (hook?.callbackId === rotation.target ? rotation.proposed : rotation.confirmed)
      : existing?.signingSecret ?? randomBytes(32).toString('hex')
    const secret = action === 'rotate' ? randomBytes(32).toString('hex') : confirmed
    // GitHub proves a fresh generation via URL. Forgejo's signed test ref
    // permits retaining the actual callback, including a lost repair reply.
    const recoveredRepair = action === 'repair' && previous?.pendingInstall?.action === 'repair'
      && hook?.callbackId === previous.pendingInstall.target
    const target = provider === 'forgejo' && (action === 'connect' || recoveredRepair)
      ? hook?.callbackId ?? generation : generation
    const stored = confirmed === secret ? confirmed : JSON.stringify({ confirmed, proposed: secret, target })
    const recoveryIds = issuedCallbacks(previous, target)
    const setupUntil = Date.now() + EXECUTOR_MCP_CALL_TIMEOUT_MS - 5_000
    const source: RepositorySource = {
      provider, host, repository, pr, ticketId, projectId, teamId, ...identity,
      generation, testing: true, observed: [], subscribed: [],
      callbackOrigin: origin, recoveryIds, setupUntil,
      pendingInstall: { action, target, reconcileUntil: setupUntil + 30_000 },
      ...(hook?.callbackId ? { callbackId: hook.callbackId } : {}),
      ...(hook ? { hookId: hook.hookId } : {}),
    }
    if (!await repositoryDestinationLive(tx, source, agentId, targetChannelId)) throw new Error(remedies.conflict)
    if (existing) {
      await tx.agentTrigger.update({ where: { id: existing.id }, data: {
        enabled: false, status: 'paused', signingSecret: stored,
        config: { ...existing.config as Prisma.InputJsonObject, repositorySource: source },
      } })
      const reserved = await lockedVersion(tx, existing.id)
      return { id: existing.id, source, secret, stored, existing, reserved }
    }
    const trigger = await createAgentTrigger(tx as PrismaClient, agentId, {
      targetChannelId, type: 'webhook', visibility: 'team', enabled: false, webhookSigningSecret: secret,
      name: scope.name ?? host + '/' + repository,
    }, { launchOrigin: scope.launchOrigin, repository: { source, key } })
    if (!trigger) throw new Error('Bind the shared agent to the target channel before connecting.')
    return { id: trigger.id, source, secret, stored, existing: null, reserved: null }
  })
}

export const connectRepository = async (
  db: PrismaClient, scope: Scope, setup: RepositorySetup, computer: RepositoryComputer, origin: string,
  admit: () => Promise<void>, signal?: AbortSignal,
): Promise<string> => {
  const attemptId = randomUUID()
  const inspection = await computer({ setup, attemptId }, signal).catch(() => {
    signal?.throwIfAborted()
    return { kind: 'refused', reason: 'offline' } as const
  })
  if (inspection.kind === 'choose') {
    return 'Choose config.repository.executorId from these eligible Computers: ' + inspection.executorIds.join(', ')
  }
  if (inspection.kind !== 'inspected') return remedy(setup, inspection.kind === 'refused' ? inspection.reason : 'uncertain')
  await admit()
  const reservation = await reconcile(db, scope, setup, inspection.identity, attemptId, origin, computer, signal)
  if ('message' in reservation) return reservation.message
  const { id, source, secret, stored, existing, reserved } = reservation
  const link = formatTriggerMarkdownLink({ name: 'Delivery history', id })
  const url = origin + '/api/triggers/' + id + '/webhook'
  let outcome: RepositoryReply = { kind: 'refused', reason: 'uncertain' }
  let refusal: { cause: unknown } | undefined
  try {
    await admit()
  } catch (cause) { refusal = { cause } }
  if (!refusal) {
    try {
      const sealed = publicEncrypt({ key: inspection.publicKey, oaepHash: 'sha256', oaepLabel: Buffer.from(url) },
        Buffer.from(secret)).toString('base64')
      const result = await computer({ setup, attemptId, sender: { triggerId: id, sealed, actor: source.actor,
        generation: source.generation, expiresAt: source.setupUntil!,
        plan: { action: setup.action, target: source.pendingInstall!.target,
          ...(source.recoveryIds ? { interrupted: source.recoveryIds } : {}) },
        ...(source.callbackId ? { callbackId: source.callbackId } : {}),
        repositoryId: source.repositoryId, ...(source.hookId ? { hookId: source.hookId } : {}) } }, signal)
      if (result.kind === 'installed' || result.kind === 'needsRepair'
        || (result.kind === 'refused' && result.reason !== 'offline')) outcome = result
    } catch { signal?.throwIfAborted() }
  }
  // A refused or missing reply is never evidence that the host did not
  // commit. Leave the pre-dispatch record intact, even on a 403 readback.
  if (!refusal && outcome.kind === 'refused') {
    return link + ' ' + remedy(setup, outcome.reason) + ' Pending reconciliation. Retry after '
      + new Date(source.pendingInstall!.reconcileUntil!).toISOString() + '.'
  }
  const saved = await db.$transaction(async tx => {
    const version = await lockedVersion(tx, id)
    const row = await tx.agentTrigger.findUnique({ where: { id } })
    const live = readRepositorySource(row?.config)
    if (!row || !live || live.generation !== source.generation || live.setupUntil !== source.setupUntil
      || row.signingSecret !== stored) throw new Error(remedies.conflict)
    if (refusal && existing) {
      // Restore only what setup still owns. An explicit pause while the
      // grant was checked must survive even when the trigger was active.
      const unchanged = version && version === reserved
      await tx.agentTrigger.update({ where: { id }, data: {
        ...(unchanged ? { enabled: existing.enabled, status: existing.status } : {}),
        signingSecret: existing.signingSecret,
        config: existing.config as Prisma.InputJsonObject,
      } })
      return live
    }
    delete live.pendingInstall
    delete live.setupUntil
    if (outcome.kind === 'installed') {
      if (outcome.callbackId !== source.pendingInstall!.target) throw new Error(remedies.conflict)
      live.hookId = outcome.hookId
      live.callbackId = outcome.callbackId
      live.subscribed = outcome.subscribed
    } else live.needsRepair = true
    // A signed test can race readback. Never promote a receipt for another
    // hook, another callback (and thus key), or another generation.
    if (!repositoryVerified(live)) {
      delete live.proof
      delete live.proofGeneration
      delete live.proofHookId
      delete live.proofCallbackId
    }
    await tx.agentTrigger.update({ where: { id }, data: {
      signingSecret: secret, config: { ...row.config as Prisma.InputJsonObject, repositorySource: live },
    } })
    return live
  })
  if (refusal) throw refusal.cause
  if (saved.needsRepair) return link + ' ' + repositoryStatus(saved)
  const kept = saved.callbackId === source.callbackId && saved.hookId === source.hookId
  return link + (kept ? ' Reused the confirmed sender. ' : ' Sender confirmed. ') + 'Paused. ' + repositoryStatus(saved)
}

export const setupRepositoryTrigger = async (
  context: BuiltinToolRuntimeContext, member: ActingMember, agentId: string,
  body: { targetChannelId?: string; targetThreadId?: string; name?: string;
    visibility?: string; config?: Record<string, unknown> },
): Promise<ToolExecutionResult> => {
  const { projectId } = await assertProjectOperatorCall(context)
  const { targetChannelId } = body
  if (!targetChannelId || body.targetThreadId || body.visibility === 'private'
    || Object.keys(body.config ?? {}).some(key => key !== 'repository')) {
    throw new Error('Use a team webhook with only config.repository and a targetChannelId in this project.')
  }
  const setup = RepositorySetupSchema.parse(body.config?.repository)
  const admit = async () => {
    if ((await assertProjectOperatorCall(context)).projectId !== projectId) throw new Error(remedies.conflict)
    const live = await resolveActingMember(context)
    requireOrganizationAdminMember(live, 'connect a repository')
    if (live.teamId !== member.teamId || !await isAgentAccessibleToActor(context.prisma, live.actorContext, agentId)) {
      throw new Error(remedies.conflict)
    }
    await requireModifiableProject(context, live, projectId)
    const ticket = await projectTicketFor(context, live, setup.ticketId)
    if (ticket.projectId !== projectId || !await context.prisma.channel.count({
      where: { AND: [buildVisibleChannelWhere(member.organizationId, member.userId, member.teamId),
        { id: targetChannelId, projectId, archivedAt: null, deletedAt: null }] },
    })) throw new Error('Choose a visible channel and a ticket from this project.')
  }
  const origin = context.personalInferenceConfig?.api.publicUrl
  if (!origin?.startsWith('https://')) throw new Error('Configure the public HTTPS API address before connecting.')
  const computer = context.devCodingToolset?.repositorySetup
  if (!computer) throw new Error(remedies.offline)
  await admit()
  const outputPreview = await connectRepository(context.prisma, {
    agentId, teamId: member.teamId, projectId, targetChannelId, name: body.name,
    launchOrigin: captureChatTriggerOrigin(context, member),
  }, setup, computer, new URL(origin).origin, admit, context.signal)
  return { toolName: 'agent_trigger_create', inputSummary: 'Repository webhook setup', outputPreview }
}
