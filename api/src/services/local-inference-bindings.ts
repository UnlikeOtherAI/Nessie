import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { prepareLocalInferenceSelectionAuthority, consumeLocalInferenceSelectionAuthority,
  lockLocalInferenceSelectionAuthority, localCliHostEngine, localCliRefusalSentence, localCliWithdrawalRefusal,
  readLocalCliComputer,
  type PreparedLocalInferenceSelectionAuthority, type PersonalInferenceAuthorityDeps,
    personalInferenceCloudPolicyAllows,
  personalInferenceHostSourceIsCurrent } from '@nessie/team-admin'
import {
  resolveScopedSetting,
} from '@nessie/runtime'
import { isExecutorLocalWeightsSource, localInferenceOwnerUserId, ObservedLocalModelSchema,
  type UoaSessionIdentity, type PersonalInferencePrincipal, isPersonalInferenceBuiltin, localModelIsSignedIn,
  } from '@nessie/schemas'
import { LOCAL_INFERENCE_ENABLED_SETTING_KEY } from '@nessie/runtime'
import { enteredModelContexts, modelContext } from './local-inference-model-context.js'

export class LocalInferenceBindingError extends Error {
  override readonly name = 'LocalInferenceBindingError'

  constructor(readonly code: string, message: string) {
    super(message)
  }
}

type Transaction = Prisma.TransactionClient

const policyLock = async (tx: Transaction, organizationId: string): Promise<void> => {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${`local-inference-policy:${organizationId}`}::text, 0)
    )
  `
}

const policyVersion = async (tx: Transaction, organizationId: string): Promise<number> => {
  const row = await tx.localInferencePolicyVersion.upsert({
    where: { organizationId },
    create: { organizationId, version: 0 },
    update: {},
    select: { version: true },
  })
  return row.version
}

const freshInventory = (observedAt: Date | null, now: Date): boolean => (
  observedAt !== null && observedAt.getTime() + 60_000 > now.getTime()
)

const selectedObservedModel = (
  inventory: unknown,
  inventoryObservedAt: Date | null,
  modelName: string,
  manifestDigest: string,
  now: Date,
  profileId: string | null = null,
) => {
  if (!freshInventory(inventoryObservedAt, now)) return null
  const parsed = ObservedLocalModelSchema.array().safeParse(inventory)
  if (!parsed.success) return null
  return parsed.data.find((model) =>
    model.name === modelName
    && (profileId ? model.inferenceSource?.kind === 'chatgpt' && model.inferenceSource.profileId === profileId
      : isExecutorLocalWeightsSource(model))
    && model.manifestDigest === manifestDigest
    && model.remoteHost === null
    && model.remoteModel === null
    && model.capabilities.length > 0,
  ) ?? null
}

/**
 * Creates the inactive exact binding the Designer's Save activates. Only the
 * host's custodian may prepare one, for their own agent (or their own copy of
 * a built-in): owner-host-only is the guard, enforced here and again at Save.
 * There is no machine-side approval. This function never changes an agent's
 * lane; Save or atomic private creation performs the activation commit.
 */
export type PrepareLocalInferenceBindingInput = {
  agentId: string
  config?: NessieConfig
  editorUoaIdentity?: UoaSessionIdentity
  editorUserId: string
  manifestDigest: string
  modelName: string
  organizationId: string
  hostId: string
  /** The editor's selected team; it scopes the local-model setting for a built-in, which has no team. */
  selectedTeamId?: string | null
}

export const prepareLocalInferenceBinding = async (
  prisma: PrismaClient,
  input: PrepareLocalInferenceBindingInput, deps: PersonalInferenceAuthorityDeps = {},
): Promise<{ bindingId: string }> => {
  const host = await prisma.localInferenceHost.findFirst({ where: { id: input.hostId,
    organizationId: input.organizationId, revokedAt: null }, select: { custodianUserId: true } })
  if (!host) throw new LocalInferenceBindingError('NOT_FOUND', 'Agent or local host not found.')
  if (host.custodianUserId !== input.editorUserId) throw new LocalInferenceBindingError('OWNER_CUSTODIAN_MISMATCH',
    'Only the owner of this computer can choose a model on it, for their own agent.')
  let authority: PreparedLocalInferenceSelectionAuthority
  try {
    authority = await prepareLocalInferenceSelectionAuthority(prisma, { ...input,
      teamId: input.selectedTeamId }, deps)
  } catch {
    throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE',
      'The original editor and computer authority could not be verified.')
  }
  return prisma.$transaction(tx => prepareLocalInferenceBindingInTransaction(tx, input, authority))
}

export const prepareLocalInferenceBindingInTransaction = async (
  tx: Prisma.TransactionClient,
  input: PrepareLocalInferenceBindingInput, authority: PreparedLocalInferenceSelectionAuthority,
): Promise<{ bindingId: string }> => {
  await lockLocalInferenceSelectionAuthority(tx, authority)
  await policyLock(tx, input.organizationId)
  const [agent, host, editor] = await Promise.all([
    tx.agent.findFirst({
      where: { id: input.agentId, deletedAt: null, OR: [{ organizationId: input.organizationId },
        { organizationId: null, systemManaged: true, OR: [{ agentKind: 'personal_assistant' },
          { agentKind: 'shared', systemSlug: 'agent-designer' }] }] },
      select: { id: true, ownerUserId: true, systemManaged: true, teamId: true,
        updatedAt: true, visibility: true, agentKind: true, systemSlug: true },
    }),
    tx.localInferenceHost.findFirst({
      where: { id: input.hostId, organizationId: input.organizationId, revokedAt: null },
      select: {
        authorizationRevision: true, connectionEpoch: true, custodianUserId: true,
        id: true, inventory: true, inventoryObservedAt: true, pausedAt: true,
        role: true, personalProfileId: true, personalTeamId: true, withdrawnAt: true, withdrawnReason: true,
        executorId: true,
        organizationId: true,
      },
    }),
    tx.user.findUnique({
      where: { id: input.editorUserId },
      select: { id: true, tokenVersion: true, uoaSub: true },
    }),
  ])
  if (!agent || !host || !editor) {
    throw new LocalInferenceBindingError('NOT_FOUND', 'Agent or local host not found.')
  }
  if (
    input.editorUoaIdentity
    && (
      editor.uoaSub !== input.editorUoaIdentity.subject
      || input.editorUoaIdentity.tokenVersion === null
    )
  ) {
    throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE',
      'The editor identity could not be verified for local inference.')
  }
  let liveAuthority: Awaited<ReturnType<typeof consumeLocalInferenceSelectionAuthority>>
  try {
    liveAuthority = await consumeLocalInferenceSelectionAuthority(tx, { ...input,
      teamId: input.selectedTeamId }, authority)
  } catch {
    throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE', 'The original editor and computer authority could not be verified.')
  }
  // A built-in is one shared row, so its binding is the editor's own private
  // choice; any other agent's binding is its owner's.
  const scopeUserId = agent.systemManaged ? editor.id : ''
  const ownerUserId = localInferenceOwnerUserId(agent, scopeUserId)
  if (!ownerUserId) {
    throw new LocalInferenceBindingError('OWNER_HOST_ONLY', 'Only a person-owned agent can use a local host.')
  }
  // The person choosing is the computer's custodian and the agent's owner:
  // nobody else, an organisation admin included, can route an agent to it.
  if (ownerUserId !== host.custodianUserId || editor.id !== host.custodianUserId) {
    throw new LocalInferenceBindingError('OWNER_CUSTODIAN_MISMATCH',
      'Only the owner of this computer can choose a model on it, for their own agent.')
  }
  let personalPrincipal: PersonalInferencePrincipal | undefined
  if (host.role === 'chatgpt') {
    if (agent.systemManaged && !isPersonalInferenceBuiltin(agent)
      || !input.config || !input.selectedTeamId || host.personalTeamId !== input.selectedTeamId
      || !host.personalProfileId || (!agent.systemManaged
        && (agent.visibility !== 'private' || agent.teamId !== input.selectedTeamId))) {
      throw new LocalInferenceBindingError('PRIVATE_OWNER_ONLY',
        'ChatGPT is available only to your private agent in the selected team.')
    }
    try {
      personalPrincipal = liveAuthority.principal
      if (!personalPrincipal) throw new Error('CHATGPT_HOST_UNAVAILABLE')
    } catch {
      throw new LocalInferenceBindingError('ENTITLEMENT_UNAVAILABLE',
        'Your ChatGPT connection or selected-team membership cannot be verified.')
    }
  }
  if (host.pausedAt) throw new LocalInferenceBindingError('HOST_PAUSED', 'This local host is paused.')
  // Claude Code or Codex: its computer's own Pause and its owner's switch there.
  const cliEngine = host.role === 'local_cli' ? localCliHostEngine(host) : null
  const computer = cliEngine ? await readLocalCliComputer(tx, host) : null
  if (cliEngine && (!computer || computer.ownerPausedAt || host.withdrawnAt)) {
    const refusal = !computer ? 'offline' : host.withdrawnAt ? localCliWithdrawalRefusal(host.withdrawnReason)
      : 'paused'
    throw new LocalInferenceBindingError(refusal === 'turned_off' ? 'HOST_TURNED_OFF'
      : refusal === 'signed_out' ? 'CLI_SIGNED_OUT' : refusal === 'not_installed' ? 'MODEL_NOT_LOCAL' : 'HOST_PAUSED',
      `${localCliRefusalSentence(refusal, cliEngine, computer?.label ?? host.id)}.`)
  }
  const resolved = await resolveScopedSetting<boolean>(tx, {
    organizationId: input.organizationId,
    teamId: agent.teamId ?? (agent.systemManaged ? input.selectedTeamId ?? null : null),
    userId: ownerUserId,
  }, LOCAL_INFERENCE_ENABLED_SETTING_KEY)
  if (resolved.value !== true) {
    throw new LocalInferenceBindingError('POLICY_DENIED', 'Local models are disabled for this work.')
  }
  const model = selectedObservedModel(
    host.inventory,
    host.inventoryObservedAt,
    input.modelName,
    input.manifestDigest,
    new Date(),
    host.role === 'chatgpt' ? host.personalProfileId : null,
  )
  if (!model) {
    throw new LocalInferenceBindingError('MODEL_NOT_LOCAL',
      'That model is not currently verified as local on the selected computer.')
  }
  if (cliEngine && (model.cliEngine !== cliEngine || !localModelIsSignedIn(model))) {
    throw new LocalInferenceBindingError('CLI_SIGNED_OUT',
      `${localCliRefusalSentence('signed_out', cliEngine, computer?.label ?? host.id)}.`)
  }
  // The context the provider reports for this model, else the one its owner entered; never a guess.
  const numCtx = modelContext(model, await enteredModelContexts(tx, host.id))
  if (numCtx === null) {
    throw new LocalInferenceBindingError('CONTEXT_REQUIRED',
      'This computer does not report the model\'s context window. Enter it to use this model.')
  }
  if (model.inferenceSource?.kind === 'chatgpt' && !await personalInferenceHostSourceIsCurrent(tx, {
    hostId: host.id, organizationId: input.organizationId, ownerUserId: editor.id, source: model.inferenceSource,
  })) throw new LocalInferenceBindingError('SOURCE_CHANGED', 'The ChatGPT account changed; select it again.')
  if (model.inferenceSource?.kind === 'chatgpt' && (!input.selectedTeamId || !model.providerModelId
    || !await personalInferenceCloudPolicyAllows(tx, { organizationId: input.organizationId,
      teamId: input.selectedTeamId, modelName: model.name, providerModelId: model.providerModelId }))) {
    throw new LocalInferenceBindingError('CLOUD_POLICY_DENIED',
      'OpenAI cloud processing is not allowed for this team.')
  }
  const version = await policyVersion(tx, input.organizationId)
  const binding = await tx.agentLocalInferenceBinding.create({
    data: {
      ...(model.inferenceSource?.kind === 'chatgpt' && personalPrincipal ? {
        inferenceSource: model.inferenceSource, personalPrincipal,
      } : {}),
      agentEditRevision: agent.updatedAt,
      agentId: agent.id,
      capabilitySnapshot: {
        capabilities: model.capabilities,
        reportedAt: model.reportedAt,
        ...(model.providerModelId ? { providerModelId: model.providerModelId } : {}),
        ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
        ...(model.identitySource ? { identitySource: model.identitySource, modelRevision: model.modelRevision } : {}),
      },
      hostAuthorizationRevision: host.authorizationRevision,
      hostConnectionEpoch: host.connectionEpoch,
      hostId: host.id,
      manifestDigest: model.manifestDigest,
      modelName: model.name,
      numCtx,
      organizationId: input.organizationId,
      ...(input.editorUoaIdentity ? { preparedEditorUoaIdentity: input.editorUoaIdentity } : {}),
      preparedEditorTokenVersion: editor.tokenVersion,
      preparedEditorUoaSubject: input.editorUoaIdentity?.subject ?? null,
      preparedEditorUoaTokenVersion: input.editorUoaIdentity?.tokenVersion ?? null,
      preparedEditorUserId: editor.id,
      policyVersion: version,
      reason: null,
      scopeUserId,
      status: 'pending',
    },
    select: { id: true },
  })
  return { bindingId: binding.id }
}
