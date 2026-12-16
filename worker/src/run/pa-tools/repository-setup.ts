import { createHash, publicEncrypt, randomBytes, randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { createAgentTrigger, isAgentAccessibleToActor, repositoryDestinationLive } from '@nessie/team-admin'
import {
  buildEntityPath, REPOSITORY_SIGNALS, readRepositorySource, repositoryVerified, RepositorySetupSchema,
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
  uncertain: 'No write was confirmed. Repeat connect to read both ends before retrying. If the signed test is missing, repair this sender.',
}
const remedy = (setup: RepositorySetup, reason: keyof typeof remedies) =>
  reason === 'signIn' && setup.provider === 'forgejo'
    ? 'Use fj auth add-token --host ' + setup.host + ' on the selected Computer. Supply a Forgejo application token with repository webhook access privately over stdin. OAuth logins cannot be refreshed by this app.'
    : remedies[reason]

export const repositoryStatus = (source: RepositorySource) => [
  source.host + '/' + source.repository + ' #' + source.pr,
  '[Verification ticket](' + buildEntityPath('ticket', { projectId: source.projectId, id: source.ticketId }) + ').',
  repositoryVerified(source) ? 'Signed delivery verified.' : 'Signed test pending. Check delivery history before enabling.',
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

const reserve = async (
  db: PrismaClient, scope: Scope, setup: RepositorySetup, identity: Identity, generation: string,
) => {
  const { projectId, teamId, agentId, targetChannelId } = scope
  const { host, repository, provider, pr, ticketId } = setup
  const key = 'repository:' + createHash('sha256').update(JSON.stringify([
    teamId, projectId, provider, host, identity.repositoryId,
  ])).digest('hex')
  return db.$transaction(async tx => {
    await lock(tx, key)
    const existing = await tx.agentTrigger.findUnique({ where: { managedSourceKey: key } })
    const previous = readRepositorySource(existing?.config)
    if (!existing && setup.action !== 'connect') throw new Error('Connect this repository before repairing or rotating it.')
    // Only an explicit repair can choose a replacement proof after a ticket
    // was archived. The project, agent, channel and repository stay pinned.
    if (existing && (!previous || setup.action !== 'repair'
      && (previous.ticketId !== ticketId || previous.pr !== pr || previous.base !== identity.base)
      || previous.repositoryId !== identity.repositoryId
      || previous.projectId !== projectId || previous.teamId !== teamId || existing.retiredAt
      || existing.agentId !== agentId || existing.targetChannelId !== targetChannelId
      || existing.scopeProjectId !== projectId || !existing.signingSecret)) throw new Error(remedies.conflict)
    if (previous?.setupUntil && previous.setupUntil > Date.now()) throw new Error('Setup is in progress. Check delivery history before retrying.')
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
    // Recover locations, never intent. A new rotation always uses a new
    // key, even if the last attempt had already rotated the host.
    const action = setup.action
    const prior = previous?.pendingInstall
    const candidates = prior ? [...prior.interrupted, prior.target] : previous?.recoveryIds ?? []
    const interrupted = [...new Set(candidates.filter(id => id !== previous?.callbackId))].slice(-16)
    const secret = !existing?.signingSecret || action === 'rotate'
      ? randomBytes(32).toString('hex') : existing.signingSecret
    const target = provider === 'github' || action === 'rotate' ? generation
      : interrupted.at(-1) ?? (action === 'connect' ? previous?.callbackId : undefined) ?? generation
    const source: RepositorySource = {
      provider, host, repository, pr, ticketId, projectId, teamId, ...identity,
      generation, testing: true, observed: [], subscribed: [],
      pendingInstall: { action, target, interrupted },
      ...(previous?.callbackId ? { callbackId: previous.callbackId } : {}),
      ...(previous?.hookId ? { hookId: previous.hookId } : {}),
    }
    if (!await repositoryDestinationLive(tx, source, agentId, targetChannelId)) throw new Error(remedies.conflict)
    // The lease spans the external write, never a database transaction.
    source.setupUntil = Date.now() + 120_000
    if (existing) {
      await tx.agentTrigger.update({ where: { id: existing.id }, data: {
        enabled: false, status: 'paused', signingSecret: secret,
        config: { ...existing.config as Prisma.InputJsonObject, repositorySource: source },
      } })
      return { id: existing.id, source, secret, existing }
    }
    const trigger = await createAgentTrigger(tx as PrismaClient, agentId, {
      targetChannelId, type: 'webhook', visibility: 'team', enabled: false, webhookSigningSecret: secret,
      name: scope.name ?? host + '/' + repository,
    }, { launchOrigin: scope.launchOrigin, repository: { source, key } })
    if (!trigger) throw new Error('Bind the shared agent to the target channel before connecting.')
    return { id: trigger.id, source, secret, existing: null }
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
  const { id, source, secret, existing } = await reserve(db, scope, setup, inspection.identity, attemptId)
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
        generation: source.generation, expiresAt: source.setupUntil!, plan: source.pendingInstall!,
        callbackId: source.callbackId,
        repositoryId: source.repositoryId, ...(source.hookId ? { hookId: source.hookId } : {}) } }, signal)
      if (result.kind !== 'choose') outcome = result
    } catch { signal?.throwIfAborted() }
  }
  const saved = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM agent_triggers WHERE id = ${id}::uuid FOR UPDATE`
    const row = await tx.agentTrigger.findUnique({ where: { id } })
    const live = readRepositorySource(row?.config)
    if (!row || !live || live.generation !== source.generation || live.setupUntil !== source.setupUntil
      || row.signingSecret !== secret) throw new Error(remedies.conflict)
    if (refusal && existing) {
      // Admission failed before dispatch. No secret or state changed on
      // the host, so restore the exact previous configuration and pin.
      await tx.agentTrigger.update({ where: { id }, data: {
        enabled: existing.enabled, status: existing.status, signingSecret: existing.signingSecret,
        config: existing.config as Prisma.InputJsonObject,
      } })
      return live
    }
    if (outcome.kind === 'installed') {
      live.hookId = outcome.hookId
      live.callbackId = live.pendingInstall!.target
      delete live.pendingInstall
      live.subscribed = outcome.subscribed
    } else if (live.testing) {
      // A late ping cannot authorize a sender whose write was never confirmed.
      live.subscribed = []
      delete live.proof
      delete live.proofGeneration
      delete live.proofHookId
      if (refusal || (outcome.kind === 'refused' && outcome.reason !== 'uncertain')) {
        // A refusal may have happened at the test request after a host
        // write. Keep exact locations for readback, never the refused verb.
        const plan = live.pendingInstall!
        if (!refusal) live.recoveryIds = [...new Set([...plan.interrupted, plan.target])].slice(-16)
        delete live.pendingInstall
      }
    }
    delete live.setupUntil
    await tx.agentTrigger.update({ where: { id }, data: {
      config: { ...row.config as Prisma.InputJsonObject, repositorySource: live },
    } })
    return live
  })
  if (refusal) throw refusal.cause
  if (outcome.kind !== 'installed') return link + ' ' + remedy(setup, outcome.kind === 'refused' ? outcome.reason : 'uncertain')
  return link + ' Paused. ' + repositoryStatus(saved)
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
