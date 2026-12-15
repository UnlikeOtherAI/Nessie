import { readTeamCodexApproval } from './team-codex.js'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { canonicalExecutorJson, UoaSessionIdentitySchema, type UoaSessionIdentity, type PersonalInferencePrincipal } from '@nessie/schemas'
import { listOpenUoaSignIns, resolveLiveEntitlementDecision, type HumanAuthorityAdmission, type HumanAuthorityReceipt,
  type HumanAuthorityScope, type LiveEntitlements } from '@nessie/runtime'
import { personalInferenceAuthorityIsUnavailable } from './personal-inference-authority-error.js'
import { preparePersonalInferenceHostPrincipal, consumePersonalInferenceHostPrincipal,
  lockPreparedPersonalInferenceHost,
  type PreparedPersonalInferenceHost } from './personal-inference-host-authority.js'
import type { PersonalInferenceAuthorityDeps } from './executor-personal-principal.js'

type Database = PrismaClient | Prisma.TransactionClient
export type LocalInferenceSelectionAuthorityInput = {
  organizationId: string; teamId?: string | null; editorUserId: string; editorUoaIdentity?: UoaSessionIdentity;
  hostId: string; config?: NessieConfig; bindingId?: string; modelName: string; manifestDigest: string;
}
declare const selectionBrand: unique symbol
export type PreparedLocalInferenceSelectionAuthority = { readonly [selectionBrand]: true }
type Retained = {
  teamApproval?: string | null; binding: string; bindingId?: string; epoch: number; scope?: HumanAuthorityScope;
  admission?: HumanAuthorityAdmission; receipt?: HumanAuthorityReceipt; host?: PreparedPersonalInferenceHost }
const selections = new WeakMap<PreparedLocalInferenceSelectionAuthority, Retained>()
const binding = (input: LocalInferenceSelectionAuthorityInput) => canonicalExecutorJson({
  organizationId: input.organizationId, teamId: input.teamId ?? null, userId: input.editorUserId,
  identity: input.editorUoaIdentity ?? null, hostId: input.hostId,
  modelName: input.modelName, manifestDigest: input.manifestDigest,
})

async function editorSource(db: Database, input: LocalInferenceSelectionAuthorityInput) {
  const [organization, user, team] = await Promise.all([
    db.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    db.user.findUnique({ where: { id: input.editorUserId }, select: { uoaSub: true, tokenVersion: true } }),
    input.teamId ? db.team.findFirst({ where: { id: input.teamId, project: { organizationId: input.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } }) : null,
  ])
  if (!organization || !user || input.teamId && !team) throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  const bound = Boolean(organization.externalOrgId || user.uoaSub || team?.externalOrgId
    || team?.externalTeamId || input.editorUoaIdentity)
  if (!bound) return { epoch: user.tokenVersion }
  const original = UoaSessionIdentitySchema.safeParse(input.editorUoaIdentity)
  if (!input.teamId || !organization.externalOrgId || !user.uoaSub || !team?.externalTeamId
    || !original.success || !original.data.assuranceCredentialId || original.data.tokenVersion === null
    || original.data.subject !== user.uoaSub || original.data.organizationId !== organization.externalOrgId
    || team.externalOrgId !== organization.externalOrgId || original.data.teamId !== team.externalTeamId) {
    throw new Error('CHATGPT_EDITOR_PROOF_REQUIRED')
  }
  return { epoch: user.tokenVersion, scope: { organizationId: input.organizationId, teamId: input.teamId,
    userId: input.editorUserId, uoaIdentity: original.data } satisfies HumanAuthorityScope }
}

/** The selecting editor and delegated host each prepare their own original proof. */
export async function prepareLocalInferenceSelectionAuthority(prisma: PrismaClient,
  input: LocalInferenceSelectionAuthorityInput, deps: PersonalInferenceAuthorityDeps = {}) {
  if (!('$transaction' in prisma)) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  const source = await editorSource(prisma, input)
  let receipt: HumanAuthorityReceipt | undefined
  if (source.scope) {
    if (!deps.humanAuthority) throw new Error('CHATGPT_AUTHORITY_UNAVAILABLE')
    const prepared = await deps.humanAuthority.prepare(source.scope)
    if (prepared.decision.status !== 'allowed' || !prepared.receipt) throw new Error(
      prepared.decision.status === 'unavailable' ? 'CHATGPT_AUTHORITY_UNAVAILABLE' : 'CHATGPT_EDITOR_PROOF_REQUIRED')
    receipt = prepared.receipt
  } else if ((await resolveLiveEntitlementDecision(prisma, { organizationId: input.organizationId,
    userId: input.editorUserId })).status !== 'allowed') throw new Error('CHATGPT_OWNER_UNAVAILABLE')
  const host = await prisma.localInferenceHost.findFirst({ where: { id: input.hostId,
    organizationId: input.organizationId, custodianUserId: input.editorUserId, revokedAt: null },
      select: { role: true, cliEngine: true, cliProfileId: true } })
  if (!host) throw new Error('CHATGPT_HOST_UNAVAILABLE')
  const teamApproval = host.role === 'local_cli' && host.cliEngine === 'codex' && host.cliProfileId
    && input.teamId && source.scope
    ? await readTeamCodexApproval(prisma, { organizationId: input.organizationId, teamId: input.teamId }) : null
  const hostReceipt = host.role === 'chatgpt' ? input.config && input.teamId
    ? await preparePersonalInferenceHostPrincipal(prisma, { config: input.config, hostId: input.hostId,
      organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.editorUserId }, deps)
    : (() => { throw new Error('CHATGPT_HOST_UNAVAILABLE') })() : undefined
  const value = Object.freeze(Object.create(null)) as PreparedLocalInferenceSelectionAuthority
  selections.set(value, { teamApproval, binding: binding(input), bindingId: input.bindingId, epoch: source.epoch,
    scope: source.scope,
    admission: deps.humanAuthority, receipt, host: hostReceipt })
  return value
}

export async function lockLocalInferenceSelectionAuthority(db: Database,
  prepared: PreparedLocalInferenceSelectionAuthority) {
  const retained = selections.get(prepared)
  if (!retained) throw new Error('CHATGPT_AUTHORITY_PREPARATION_REQUIRED')
  if (retained.host) await lockPreparedPersonalInferenceHost(db, retained.host)
}

/** Local comparisons and custody locks only: an activated editor can never borrow the host proof. */
export async function consumeLocalInferenceSelectionAuthority(db: Database,
  input: LocalInferenceSelectionAuthorityInput,
  prepared: PreparedLocalInferenceSelectionAuthority): Promise<{
    teamApproval?: string | null; principal?: PersonalInferencePrincipal
    entitlements: Exclude<LiveEntitlements, { kind: 'denied' }> }> {
  const retained = selections.get(prepared)
  if (!retained || retained.binding !== binding(input) || retained.bindingId && retained.bindingId !== input.bindingId) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  const source = await editorSource(db, input)
  if (source.epoch !== retained.epoch || Boolean(source.scope) !== Boolean(retained.scope)) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  let entitlements: Exclude<LiveEntitlements, { kind: 'denied' }>
  if (source.scope) {
    if (!retained.admission || !retained.receipt) throw new Error('CHATGPT_AUTHORITY_UNAVAILABLE')
    const decision = await retained.admission.consume(db, source.scope, retained.receipt)
    if (decision.status === 'unavailable' || decision.status === 'expired') throw new Error('CHATGPT_AUTHORITY_UNAVAILABLE')
    if (decision.status !== 'allowed') throw new Error('CHATGPT_EDITOR_PROOF_REQUIRED')
    entitlements = decision.entitlements
  } else {
    const local = await resolveLiveEntitlementDecision(db, { organizationId: input.organizationId,
      userId: input.editorUserId })
    if (local.status !== 'allowed') throw new Error('CHATGPT_OWNER_UNAVAILABLE')
    entitlements = local.entitlements
  }
  if (!retained.host) return { entitlements, teamApproval: retained.teamApproval }
  if (!input.config || !input.teamId) throw new Error('CHATGPT_HOST_UNAVAILABLE')
  return { entitlements, principal: await consumePersonalInferenceHostPrincipal(db, { config: input.config,
    hostId: input.hostId,
    organizationId: input.organizationId, teamId: input.teamId, ownerUserId: input.editorUserId }, retained.host) }
}

type BindingRow = { hostId: string; modelName: string; manifestDigest: string;
  preparedEditorTokenVersion: number | null; preparedEditorUoaIdentity: unknown
  preparedEditorUoaSubject: string | null }
type BindingScope = Omit<LocalInferenceSelectionAuthorityInput, 'hostId' | 'modelName' | 'manifestDigest'>
type BindingInput = { bindingId: string; organizationId: string; editorUserId: string; teamId?: string | null;
  config?: NessieConfig; status?: 'pending' | 'active' }

const bindingSelection = (row: BindingRow, input: BindingScope, identity?: UoaSessionIdentity) => ({
  ...input, hostId: row.hostId, modelName: row.modelName, manifestDigest: row.manifestDigest,
  ...(identity ? { editorUoaIdentity: identity } : {}) })

/** Save re-proves the exact sign-in that prepared the choice, under its own sign-out epoch. */
async function savingSelection(db: Database, row: BindingRow, input: BindingScope) {
  const original = UoaSessionIdentitySchema.safeParse(row.preparedEditorUoaIdentity)
  const selection = bindingSelection(row, input, original.success ? original.data : undefined)
  const source = await editorSource(db, selection)
  if (row.preparedEditorTokenVersion === null || source.epoch !== row.preparedEditorTokenVersion) {
    throw new Error('CHATGPT_EDITOR_PROOF_REQUIRED')
  }
  return selection
}

/** The person who saved the choice must still be the same UOA person; their sign-in may be any open one. */
const standingIdentityMatches = (row: BindingRow, identity?: UoaSessionIdentity) =>
  !identity || row.preparedEditorUoaSubject === null || row.preparedEditorUoaSubject === identity.subject

/**
 * An active choice is a standing grant: it lasts until its owner changes or
 * removes it. Each use admits the owner with one of their own open sign-ins
 * in the agent's team (`listOpenUoaSignIns`) rather than only the sign-in that
 * saved it, so signing out, a session ending or a sign-out everywhere never
 * undoes the choice. UOA still decides every proof, and an owner who is no
 * longer a member is refused. With none it can admit, the owner must sign in.
 */
async function prepareStandingSelection(prisma: PrismaClient, row: BindingRow, input: BindingScope,
  deps: PersonalInferenceAuthorityDeps) {
  const identities = input.teamId ? (await listOpenUoaSignIns(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, userId: input.editorUserId })).filter(identity => standingIdentityMatches(row, identity))
    : []
  // An install with no identity provider has no sign-in proof to choose: its own membership decides.
  if (identities.length === 0) {
    return prepareLocalInferenceSelectionAuthority(prisma, bindingSelection(row, input), deps).catch((error) => {
      throw error instanceof Error && error.message === 'CHATGPT_EDITOR_PROOF_REQUIRED'
        ? new Error('LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED') : error
    })
  }
  let unavailable = false
  for (const identity of identities) {
    try {
      return await prepareLocalInferenceSelectionAuthority(prisma, bindingSelection(row, input, identity), deps)
    } catch (error) {
      if (personalInferenceAuthorityIsUnavailable(error)) unavailable = true
      else if (!(error instanceof Error) || error.message !== 'CHATGPT_EDITOR_PROOF_REQUIRED') throw error
    }
  }
  throw new Error(unavailable ? 'CHATGPT_AUTHORITY_UNAVAILABLE' : 'LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED')
}

export async function prepareLocalInferenceBindingActivation(prisma: PrismaClient, input: BindingInput,
  deps: PersonalInferenceAuthorityDeps = {}) {
  const status = input.status ?? 'pending'
  const row = await prisma.agentLocalInferenceBinding.findFirst({ where: { id: input.bindingId,
    organizationId: input.organizationId, preparedEditorUserId: input.editorUserId, status } })
  if (!row) throw new Error('CHATGPT_BINDING_UNAVAILABLE')
  return status === 'active' ? prepareStandingSelection(prisma, row, input, deps)
    : prepareLocalInferenceSelectionAuthority(prisma, await savingSelection(prisma, row, input), deps)
}

export async function consumeLocalInferenceBindingAuthority(db: Database, input: BindingInput,
  prepared: PreparedLocalInferenceSelectionAuthority) {
  const status = input.status ?? 'active'
  const row = await db.agentLocalInferenceBinding.findFirst({ where: { id: input.bindingId,
    organizationId: input.organizationId, preparedEditorUserId: input.editorUserId, status } })
  if (!row) throw new Error('CHATGPT_BINDING_UNAVAILABLE')
  if (status === 'pending') {
    return consumeLocalInferenceSelectionAuthority(db, await savingSelection(db, row, input), prepared)
  }
  // The open sign-in chosen at preparation; its custody row is locked and rechecked on consumption.
  const identity = selections.get(prepared)?.scope?.uoaIdentity
  if (!standingIdentityMatches(row, identity)) throw new Error('CHATGPT_AUTHORITY_CHANGED')
  return consumeLocalInferenceSelectionAuthority(db, bindingSelection(row, input, identity), prepared)
    .catch((error) => {
      throw error instanceof Error && error.message === 'CHATGPT_EDITOR_PROOF_REQUIRED'
        ? new Error('LOCAL_MODEL_OWNER_SIGN_IN_REQUIRED') : error
    })
}
