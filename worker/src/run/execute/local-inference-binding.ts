import { prepareRunLocalInferenceSource, deferUnavailablePersonalAuthority } from './local-inference-source-authority.js'
import { publishPersonalInferenceRunSource } from '@nessie/db'
import { localInferenceScopePolicyRefusal } from './local-inference-scope-policy.js'
import { runRequesterUserId } from './local-inference-recipient.js'
import { localCliHostEngine, localCliHostRefusal, localCliRefusalSentence, localInferenceTeamShareAllows,
  readLocalCliComputer } from '@nessie/team-admin'
import { resolvePersonalInferenceBinding } from './personal-inference-binding.js'
import { isExecutorLocalWeightsSource, localModelIsSignedIn, ObservedLocalModelSchema,
  type LocalCliEngine, type PersonalInferenceRunSnapshot } from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'
import { overlayPrivateBuiltInModelChoice, runLocalInferenceScope } from './private-builtin-choice.js'
import type { ExecutionDependencies, RunContext } from './types.js'

export type RunLocalInferenceBinding = {
  lockSourceAuthority?: (tx: Prisma.TransactionClient) => Promise<void>
  sourceStillAuthorized?: (tx: Prisma.TransactionClient) => Promise<boolean>
  personalInference?: PersonalInferenceRunSnapshot
  bindingId: string
  hostEpoch: number
  hostId: string
  manifestDigest: string
  modelName: string
  maxOutputTokens?: number
  supportsVision?: boolean
  /** False only when the computer reports the model without tool calling. */
  supportsTools?: boolean
  numCtx: number
  revision: number
  /**
   * Claude Code or Codex on the computer (a `local_cli` host): the CLI has no
   * per-call output cap, so no attempt to it carries one.
   */
  cliEngine?: LocalCliEngine
}

export type RunLocalInferenceResolution =
  | { kind: 'not-local' }
  | { binding: RunLocalInferenceBinding; kind: 'local' }
  | { kind: 'unavailable'; reason: string; remedy?: LocalInferenceRemedy }

/**
 * What fixes a refused local model, so the notice names the one action that
 * helps. `on-computer`: something only the computer's owner changes there —
 * resume it, turn the engine back on, or sign its CLI in.
 */
export type LocalInferenceRemedy = 'sign-in' | 'owner-sign-in' | 'choose-again' | 'share' | 'on-computer'

const localOutputCap = (snapshot: unknown): number | undefined => {
  const value = snapshot && typeof snapshot === 'object'
    ? (snapshot as { maxOutputTokens?: unknown }).maxOutputTokens : undefined
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100_000 ? value : undefined
}

const freshHost = (lastSeenAt: Date | null, now: Date): boolean =>
  lastSeenAt !== null && lastSeenAt.getTime() + 60_000 > now.getTime()

const selectedLocalModelIsFresh = (input: {
  inventory: unknown
  inventoryObservedAt: Date | null
  manifestDigest: string
  modelName: string
  now: Date
}): boolean => {
  if (!freshHost(input.inventoryObservedAt, input.now)) return false
  const models = ObservedLocalModelSchema.array().safeParse(input.inventory)
  return models.success && models.data.some((model) => (
    model.name === input.modelName
    && isExecutorLocalWeightsSource(model)
    && model.manifestDigest === input.manifestDigest
    && model.remoteHost === null
    && model.remoteModel === null
    && model.capabilities.includes('text')
    && localModelIsSignedIn(model)
  ))
}

/**
 * Resolves the explicit local-device lane at run admission. This deliberately
 * does not fall through to either Ledger or a subscription: a dangling pin is
 * a customer-visible repair state, not permission to move prompt bytes.
 */
const resolveLocalInferenceBinding = async (
  deps: ExecutionDependencies,
  context: RunContext,
  receiptOnly: boolean,
): Promise<RunLocalInferenceResolution> => {
  // A built-in's own binding is the private choice of its sole reader. Only a
  // built-in waits for it, so any other agent's binding read still starts at
  // once beside the dispatch's recipient read.
  if (context.agent.systemManaged) await overlayPrivateBuiltInModelChoice(deps, context)
  const personal = await resolvePersonalInferenceBinding(deps, context)
  if (personal) return personal
  const { ownerUserId, scopeUserId } = runLocalInferenceScope(context)
  const bindingId = context.agent.localInferenceBindingId ?? null
  if (!bindingId && context.agent.provider !== 'local/ollama') {
    return { kind: 'not-local' }
  }
  if (!bindingId) {
    return {
      kind: 'unavailable',
      reason: 'This agent’s local model connection needs to be selected again',
    }
  }
  const binding = await deps.prisma.agentLocalInferenceBinding.findFirst({
    where: {
      agentId: context.agent.id,
      id: bindingId,
      organizationId: context.channel.organizationId,
      scopeUserId,
      status: 'active',
    },
    select: {
      hostId: true,
      id: true,
      manifestDigest: true,
      modelName: true,
      numCtx: true,
      capabilitySnapshot: true,
      preparedEditorUoaSubject: true,
      revision: true,
    },
  })
  const host = binding
    ? await deps.prisma.localInferenceHost.findFirst({
      where: { id: binding.hostId, organizationId: context.channel.organizationId },
      select: {
        connectionEpoch: true, custodianUserId: true, id: true, inventory: true,
        inventoryObservedAt: true, lastSeenAt: true,
        pausedAt: true, revokedAt: true,
        role: true, cliEngine: true, executorId: true, organizationId: true, withdrawnAt: true, withdrawnReason: true,
      },
    })
    : null
  if (!binding || !host || !ownerUserId || host.custodianUserId !== ownerUserId) {
    return {
      kind: 'unavailable',
      reason: 'This agent’s local model connection needs repair',
    }
  }
  if (host.revokedAt || !receiptOnly && host.pausedAt) {
    return {
      kind: 'unavailable',
      reason: host.pausedAt
        ? 'The selected local host is paused'
        : 'The selected local host was revoked',
    }
  }
  // Claude Code or Codex: the computer's Pause, the owner's switch there and
  // the CLI's sign-in each stop it, in words that say which. A receipt for a
  // turn it already finished is still read.
  const cliEngine = host.role === 'local_cli' ? localCliHostEngine(host) : null
  if (host.role === 'local_cli' && !cliEngine) {
    return { kind: 'unavailable', reason: 'This agent’s local model connection needs repair' }
  }
  if (cliEngine && !receiptOnly) {
    const computer = await readLocalCliComputer(deps.prisma, host)
    const refusal = localCliHostRefusal(host, computer, binding.modelName)
    if (refusal) {
      return { kind: 'unavailable', remedy: 'on-computer',
        reason: localCliRefusalSentence(refusal, cliEngine, computer?.label ?? 'its computer') }
    }
  }
  if (!receiptOnly && !freshHost(host.lastSeenAt, new Date())) {
    return {
      kind: 'unavailable',
      reason: 'The selected local host is offline',
    }
  }
  if (!receiptOnly && !selectedLocalModelIsFresh({
    inventory: host.inventory,
    inventoryObservedAt: host.inventoryObservedAt,
    manifestDigest: binding.manifestDigest,
    modelName: binding.modelName,
    now: new Date(),
  })) {
    return {
      kind: 'unavailable',
      reason: 'The selected local model is no longer available',
    }
  }
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  // A teammate asking a team agent whose model runs on its owner's computer
  // may use it only while that computer is shared with everyone in this team.
  const requesterUserId = runRequesterUserId(context)
  const teamShare = requesterUserId && requesterUserId !== ownerUserId && !context.agent.systemManaged
    ? { agentId: context.agent.id, hostId: binding.hostId, requesterUserId } : undefined
  if (teamShare && !await localInferenceTeamShareAllows(deps.prisma, { agentId: teamShare.agentId,
    hostId: teamShare.hostId, organizationId: context.channel.organizationId, teamId })) {
    return { kind: 'unavailable', reason: 'This agent’s model runs on a computer that is not shared with this team',
      remedy: 'share' }
  }
  let original: Awaited<ReturnType<typeof prepareRunLocalInferenceSource>>
  try {
    original = await prepareRunLocalInferenceSource(deps, context, { bindingId: binding.id, ownerUserId, teamId,
      editorWasBound: Boolean(binding.preparedEditorUoaSubject), ...(teamShare ? { teamShare } : {}) })
  } catch (error) {
    deferUnavailablePersonalAuthority(error)
    // Only a closed refusal code is logged, never an arbitrary error's text.
    const code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'UNEXPECTED'
    console.warn(`[worker] run ${context.run.id} local binding ${binding.id} authority refused: ${code}`)
    // The requester's own session proof is checked first; the model choice is
    // fine, so sending them to repair it would be the wrong remedy.
    if (code === 'PERSONAL_RUN_PROOF_REQUIRED') {
      return { kind: 'unavailable', reason: 'Your sign-in could not be verified', remedy: 'sign-in' }
    }
    // The saved choice stands; it needs its owner signed in somewhere, not chosen again.
    if (code === 'LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED') {
      return { kind: 'unavailable', reason: 'This agent’s local model needs its owner signed in to Nessie in this team',
        remedy: 'owner-sign-in' }
    }
    return { kind: 'unavailable', reason: 'The original local model authority cannot be verified', remedy: 'choose-again' }
  }
  const policyRefusal = await localInferenceScopePolicyRefusal(deps, context, {
    ownerUserId, entitlements: original.entitlements,
  })
  if (policyRefusal) return policyRefusal
  return {
    binding: {
      sourceStillAuthorized: original.sourceStillAuthorized, lockSourceAuthority: original.lockSourceAuthority,
      bindingId: binding.id,
      hostEpoch: host.connectionEpoch,
      hostId: binding.hostId,
      manifestDigest: binding.manifestDigest,
      modelName: binding.modelName,
      numCtx: binding.numCtx,
      supportsVision: localBindingSupportsVision(binding.capabilitySnapshot),
      supportsTools: localBindingSupportsTools(binding.capabilitySnapshot),
      ...(localOutputCap(binding.capabilitySnapshot) === undefined || cliEngine ? {}
        : { maxOutputTokens: localOutputCap(binding.capabilitySnapshot) }),
      ...(cliEngine ? { cliEngine } : {}),
      revision: binding.revision,
    },
    kind: 'local',
  }
}

const snapshotCapabilities = (snapshot: unknown): unknown[] | null => {
  if (!snapshot || typeof snapshot !== 'object') return null
  const capabilities = (snapshot as { capabilities?: unknown }).capabilities
  return Array.isArray(capabilities) ? capabilities : null
}

/** Images reach any local model whose computer reports it can see them. */
export const localBindingSupportsVision = (snapshot: unknown): boolean =>
  snapshotCapabilities(snapshot)?.includes('vision') === true

/** A model its computer reports without tool calling still answers, just without tools. */
export const localBindingSupportsTools = (snapshot: unknown): boolean =>
  snapshotCapabilities(snapshot)?.includes('tools') !== false

export const resolveRunLocalInferenceBinding = (
  deps: ExecutionDependencies, context: RunContext,
): Promise<RunLocalInferenceResolution> => resolveLocalInferenceBinding(deps, context, false)

/** Known receipts need live authority, but do not send another byte to the host. */
export const resolveLocalInferenceReceiptBinding = (
  deps: ExecutionDependencies, context: RunContext,
): Promise<RunLocalInferenceResolution> => resolveLocalInferenceBinding(deps, context, true)

/**
 * Write the selected local lane to the Run before a budget or provider path is
 * allowed to continue.  A retry may repeat the exact pin, but a stale worker
 * can never replace it with a newly selected binding or host.  This is the
 * run-level counterpart to the durable Agent selection: spawned child agents
 * do not inherit a binding merely because one parent run happened to use it.
 */
export const persistRunLocalInferenceBinding = async (
  prisma: Pick<PrismaClient, 'run' | '$executeRaw'>,
  input: { binding: RunLocalInferenceBinding; runId: string },
): Promise<void> => {
  if (input.binding.personalInference) {
    if (!await publishPersonalInferenceRunSource(prisma, input.runId, input.binding.personalInference)) {
      throw new Error('Personal inference run source changed or an opposite route already claimed it.')
    }
    return
  }
  const existingOrExactPin = {
    OR: [
      {
        localInferenceBindingId: null,
        localInferenceBindingRevision: null,
        localInferenceHostEpoch: null,
        localInferenceHostId: null,
        localInferenceModelDigest: null,
      },
      {
        localInferenceBindingId: input.binding.bindingId,
        localInferenceBindingRevision: input.binding.revision,
        localInferenceHostEpoch: input.binding.hostEpoch,
        localInferenceHostId: input.binding.hostId,
        localInferenceModelDigest: input.binding.manifestDigest,
      },
    ],
  }
  const updated = await prisma.run.updateMany({
    where: { id: input.runId, personalInferenceSnapshot: { equals: Prisma.DbNull }, ...existingOrExactPin },
    data: {
      localInferenceBindingId: input.binding.bindingId,
      localInferenceBindingRevision: input.binding.revision,
      localInferenceHostEpoch: input.binding.hostEpoch,
      localInferenceHostId: input.binding.hostId,
      localInferenceModelDigest: input.binding.manifestDigest,
      modelContextWindowTokens: input.binding.numCtx,
    },
  })
  if (updated.count !== 1) {
    throw new Error('Local inference run pin changed before admission completed.')
  }
}

export const localInferenceUnavailableNotice = (input: {
  /** The agent whose Settings → Model the owner repairs it from. */
  agentId: string
  isOwnerViewing: boolean
  reason: string
  remedy?: LocalInferenceRemedy
}): string => {
  const model = `[Settings → Model](/admin/agents/${input.agentId}?tab=settings)`
  if (input.remedy === 'sign-in') return `${input.reason}. Sign out, sign in again, then send your message again.`
  if (input.remedy === 'owner-sign-in') {
    return input.isOwnerViewing ? `${input.reason}. Sign in to Nessie in this team, then send your message again.`
      : `${input.reason}. It works again as soon as they sign in.`
  }
  // Sharing is the computer owner's switch, whoever is reading.
  if (input.remedy === 'share') return `${input.reason}. Ask its owner to share that computer with everyone in the team.`
  // The reason already names what to do on the computer; only its owner can.
  if (input.remedy === 'on-computer') {
    return input.isOwnerViewing ? `${input.reason}.` : `${input.reason}. Only the computer's owner can change that.`
  }
  if (!input.isOwnerViewing) return `${input.reason}. Ask this agent’s owner to repair its local model connection.`
  // The saved choice's proof never heals on its own: link the one control that renews it.
  return input.remedy === 'choose-again'
    ? `${input.reason}. Press Choose again in this agent’s ${model}. If that is refused, sign out and back in first.`
    : `${input.reason}. Repair it in this agent’s ${model}.`
}
