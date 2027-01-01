import { inheritSubscriptionPin, RunFundingChanged } from './subscription-binding.js'
import { assertBoardResearchLocalOutput, boardResearchLocalReferences, prepareBoardResearchLocalAuthority } from './board-research-local-authority.js'
import { prepareRunLocalInferenceSource, deferUnavailablePersonalAuthority } from './local-inference-source-authority.js'
import { publishPersonalInferenceRunSource } from '@nessie/db'
import { localInferenceScopePolicyRefusal } from './local-inference-scope-policy.js'
import { runRequesterUserId } from './local-inference-recipient.js'
import { localInferenceTeamShareAllows } from '@nessie/team-admin'
import { resolvePersonalInferenceBinding } from './personal-inference-binding.js'
import { isExecutorLocalWeightsSource, ObservedLocalModelSchema, type AgentFailureNoticeKey,
  type PersonalInferenceRunSnapshot, type BoardResearchInputAuthority } from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'
import { overlayPrivateBuiltInModelChoice, runLocalInferenceScope } from './private-builtin-choice.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import { localCliEngineRefusal, runLocalCliEngine, type RunLocalCliEngine } from './local-cli-engine.js'

export type RunLocalInferenceBinding = {
  /** Explicit board-work capability; ordinary local/personal lanes have no extra output hook. */
  assertOutputAuthority?: (proof: BoardResearchInputAuthority | null) => Promise<void>
  boardResearch?: { authorizationId: string; workId: string }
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
  /** Claude Code or Codex on the computer: it takes no output cap and no inference source. */
  cli?: RunLocalCliEngine
}

export type RunLocalInferenceResolution =
  | { kind: 'not-local' }
  | { binding: RunLocalInferenceBinding; kind: 'local' }
  | { kind: 'unavailable'; reason: string; remedy?: LocalInferenceRemedy; ownerStep?: string
      offlineCliLastSeenAt?: Date; modelFailureReason?: AgentFailureNoticeKey }

/**
 * What fixes a refused local model, so the notice names the one action that
 * helps. `computer`: something only the computer's owner does on it
 * (`ownerStep`), such as signing a CLI engine back in.
 */
/** Authority refusal codes that prove the binding or host is permanently gone, never a race or outage. */
const PERMANENT_LOCAL_AUTHORITY_CODES = new Set(['CHATGPT_BINDING_UNAVAILABLE', 'CHATGPT_HOST_UNAVAILABLE'])

export type LocalInferenceRemedy = 'sign-in' | 'owner-sign-in' | 'choose-again' | 'share' | 'computer'

const localOutputCap = (snapshot: unknown): number | undefined => {
  const value = snapshot && typeof snapshot === 'object'
    ? (snapshot as { maxOutputTokens?: unknown }).maxOutputTokens : undefined
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100_000 ? value : undefined
}

const freshHost = (lastSeenAt: Date | null, now: Date): boolean =>
  lastSeenAt !== null && lastSeenAt.getTime() + 60_000 > now.getTime()

/** The selected model as its computer reports it now, or null when it is not reported. */
const selectedLocalModel = (input: {
  inventory: unknown
  inventoryObservedAt: Date | null
  manifestDigest: string
  modelName: string
  now: Date
  cliEngine: string | null
}) => {
  if (!freshHost(input.inventoryObservedAt, input.now)) return null
  const models = ObservedLocalModelSchema.array().safeParse(input.inventory)
  return models.success ? models.data.find((model) => (
    model.name === input.modelName
    && isExecutorLocalWeightsSource(model)
    && (model.cliEngine ?? null) === input.cliEngine
    && model.manifestDigest === input.manifestDigest
    && model.remoteHost === null
    && model.remoteModel === null
    && model.capabilities.includes('text')
  )) ?? null : null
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
  if (context.agent.localInferenceBindingId || context.agent.provider === 'executor/chatgpt'
    || context.agent.provider === 'local/ollama') {
    await inheritSubscriptionPin(deps, context)
  }
  // A changed agent default cannot move an existing subscription run to a device.
  if (context.run.modelSubscriptionId) return { kind: 'not-local' }
  if (context.run.localInferenceBindingId && !context.run.personalInferenceSnapshot
    && (context.run.localInferenceBindingId !== context.agent.localInferenceBindingId
      || context.agent.provider === 'executor/chatgpt')) {
    return { kind: 'unavailable', reason: 'This run’s local model connection was removed or replaced' }
  }
  const boardResearch = await prepareBoardResearchLocalAuthority(deps.prisma, context, deps.humanAuthorityAdmission)
  const personal = boardResearch ? null : await resolvePersonalInferenceBinding(deps, context)
  if (personal) return personal
  const { ownerUserId, scopeUserId } = runLocalInferenceScope(context)
  const bindingId = context.agent.localInferenceBindingId ?? null
  if (!bindingId && context.agent.provider !== 'local/ollama') {
    return { kind: 'not-local' }
  }
  if (!bindingId) {
    return {
      kind: 'unavailable',
      modelFailureReason: 'local_configuration',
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
        pausedAt: true, revokedAt: true, role: true, cliEngine: true, cliWithdrawnReason: true, cliWithdrawnAt: true,
        executorId: true,
      },
    })
    : null
  const cli = host ? runLocalCliEngine(host, host.role === 'local_cli' && host.executorId
    ? (await deps.prisma.executor.findFirst({ where: { id: host.executorId,
      organizationId: context.channel.organizationId }, select: { label: true } }))?.label : null) : null
  if (!binding || !host || !ownerUserId || host.custodianUserId !== ownerUserId) {
    return {
      kind: 'unavailable',
      modelFailureReason: 'local_configuration',
      reason: 'This agent’s local model connection needs repair',
    }
  }
  if (host.revokedAt) {
    return {
      kind: 'unavailable',
      modelFailureReason: 'local_configuration',
      reason: 'The selected local host was revoked',
    }
  }
  if (!receiptOnly && host.pausedAt) {
    return {
      kind: 'unavailable',
      reason: 'The selected local host is paused',
    }
  }
  // Turned off on the computer, or signed out or gone there: said instead of
  // "offline", which a withdrawn engine also is.
  const now = new Date()
  const offline = !receiptOnly && !freshHost(host.lastSeenAt, now)
  const model = receiptOnly ? null : selectedLocalModel({
    inventory: host.inventory,
    inventoryObservedAt: host.inventoryObservedAt,
    manifestDigest: binding.manifestDigest,
    modelName: binding.modelName,
    now,
    cliEngine: cli?.engine ?? null,
  })
  const cliRefusal = cli && !receiptOnly ? localCliEngineRefusal(cli, { withdrawnReason: host.cliWithdrawnReason,
    signedOut: model?.cliEngineState === 'signed_out' }) : null
  if (offline && !cliRefusal && (!cli || !context.run.ticketWorkId)) {
    return { kind: 'unavailable', reason: 'The selected local host is offline' }
  }
  if (!cliRefusal && !offline && !receiptOnly && !model) {
    return {
      kind: 'unavailable',
      reason: 'The selected local model is no longer available',
    }
  }
  const teamId = context.channel.owningTeamId ?? context.channel.teamId
  // Local weights require the computer share when a teammate asks.
  const requesterUserId = boardResearch?.sponsorUserId ?? runRequesterUserId(context)
  // A team CLI binding must be approved even for the owner, a retry, or an unattended trigger.
  const teamCli = host.role === 'local_cli' && context.agent.visibility === 'team'
  const teamShare = !context.agent.systemManaged && (teamCli || requesterUserId && requesterUserId !== ownerUserId)
    ? { agentId: context.agent.id, hostId: binding.hostId, requesterUserId: requesterUserId ?? ownerUserId } : undefined
  if (teamShare && !await localInferenceTeamShareAllows(deps.prisma, { agentId: teamShare.agentId,
    hostId: teamShare.hostId, bindingId: binding.id, organizationId: context.channel.organizationId, teamId })) {
    if (teamCli) return { kind: 'unavailable',
      reason: 'This agent needs an approved team Codex connection', remedy: 'choose-again' }
    return { kind: 'unavailable', reason: 'This agent’s model runs on a computer that is not shared with this team',
      remedy: 'share' }
  }
  // Named only to those who may use the computer: its owner, or a teammate it is shared with.
  if (cliRefusal) return { kind: 'unavailable', ...cliRefusal, remedy: 'computer' }
  if (offline) {
    // The last report can justify a brief wait, never an inference call. A fresh
    // inventory and current authority are still required to admit the job.
    const last = cli && host.lastSeenAt && !host.cliWithdrawnAt && host.inventoryObservedAt
      && +host.inventoryObservedAt >= +host.lastSeenAt - 60_000
      ? selectedLocalModel({ inventory: host.inventory, inventoryObservedAt: host.inventoryObservedAt,
        manifestDigest: binding.manifestDigest, modelName: binding.modelName, cliEngine: cli.engine,
        now: host.inventoryObservedAt }) : null
    return { kind: 'unavailable', reason: 'The selected local host is offline',
      ...(last?.cliEngineState === 'ready' && host.lastSeenAt ? { offlineCliLastSeenAt: host.lastSeenAt } : {}) }
  }
  let original: Awaited<ReturnType<typeof prepareRunLocalInferenceSource>>
  try {
    original = await prepareRunLocalInferenceSource(deps, context, { bindingId: binding.id, ownerUserId, teamId,
      editorWasBound: Boolean(binding.preparedEditorUoaSubject), ...(teamShare ? { teamShare } : {}),
      ...(boardResearch ? { boardResearch } : {}) })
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
    return {
      kind: 'unavailable',
      ...(PERMANENT_LOCAL_AUTHORITY_CODES.has(code) ? { modelFailureReason: 'local_configuration' } : {}),
      reason: 'The original local model authority cannot be verified',
      remedy: 'choose-again',
    }
  }
  const policyRefusal = await localInferenceScopePolicyRefusal(deps, context, {
    ownerUserId, entitlements: original.entitlements,
  })
  if (policyRefusal) return policyRefusal
  return {
    binding: {
      sourceStillAuthorized: original.sourceStillAuthorized, lockSourceAuthority: original.lockSourceAuthority,
      ...(boardResearch ? { boardResearch: boardResearchLocalReferences(boardResearch, context),
        assertOutputAuthority: proof => assertBoardResearchLocalOutput(
        deps.prisma, boardResearch, context, proof, deps.humanAuthorityAdmission) } : {}),
      bindingId: binding.id,
      hostEpoch: host.connectionEpoch,
      hostId: binding.hostId,
      manifestDigest: binding.manifestDigest,
      modelName: binding.modelName,
      numCtx: binding.numCtx,
      supportsVision: localBindingSupportsVision(binding.capabilitySnapshot),
      supportsTools: localBindingSupportsTools(binding.capabilitySnapshot),
      ...(localOutputCap(binding.capabilitySnapshot) === undefined ? {}
        : { maxOutputTokens: localOutputCap(binding.capabilitySnapshot) }),
      revision: binding.revision,
      ...(cli ? { cli } : {}),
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
      throw new RunFundingChanged('Personal inference run source changed or an opposite route already claimed it.')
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
    where: { id: input.runId, personalInferenceSnapshot: { equals: Prisma.DbNull },
      modelSubscriptionId: null, organisationModelPin: { equals: Prisma.DbNull }, ...existingOrExactPin },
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
    throw new RunFundingChanged('Local inference run pin changed before admission completed.')
  }
}

export const localInferenceUnavailableNotice = (input: {
  /** The agent whose Settings → Model the owner repairs it from. */
  agentId: string
  isOwnerViewing: boolean
  reason: string
  remedy?: LocalInferenceRemedy
  ownerStep?: string
}): string => {
  const model = `[Settings → Model](/admin/agents/${input.agentId}?tab=settings)`
  if (input.remedy === 'computer') {
    return input.isOwnerViewing && input.ownerStep
      ? `${input.reason}. ${input.ownerStep}, then send your message again.`
      : `${input.reason}. It works again once its owner makes it available there.`
  }
  if (input.remedy === 'sign-in') return `${input.reason}. Sign out, sign in again, then send your message again.`
  if (input.remedy === 'owner-sign-in') {
    return input.isOwnerViewing ? `${input.reason}. Sign in to Nessie in this team, then send your message again.`
      : `${input.reason}. It works again as soon as they sign in.`
  }
  // Sharing is the computer owner's switch, whoever is reading.
  if (input.remedy === 'share') return `${input.reason}. Ask its owner to share that computer with everyone in the team.`
  if (!input.isOwnerViewing) return `${input.reason}. Ask this agent’s owner to repair its local model connection.`
  // The saved choice's proof never heals on its own: link the one control that renews it.
  return input.remedy === 'choose-again'
    ? `${input.reason}. Press Choose again in this agent’s ${model}. If that is refused, sign out and back in first.`
    : `${input.reason}. Repair it in this agent’s ${model}.`
}
