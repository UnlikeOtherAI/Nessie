import { PersonalInferenceAuthorityUnavailableError, personalInferenceAuthorityIsUnavailable } from '@nessie/team-admin'
import { readRunAuthorityOrigin } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { NessieConfig } from '@nessie/config'
import { AuthorizedActionContextSchema, PersonalInferenceAuthoritySchema, 
  PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import { hashJsonValue,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareLocalInferenceBindingActivation, consumeLocalInferenceBindingAuthority,
  lockLocalInferenceSelectionAuthority,
  preparePersonalInferenceRunAuthority, consumePersonalInferenceRunAuthority,
  type PreparedPersonalInferenceRunAuthority, type PreparedLocalInferenceSelectionAuthority } from '@nessie/team-admin'

declare const attemptBrand: unique symbol
export type PreparedPersonalInferenceAttempt = { readonly [attemptBrand]: true }
type Prepared = { id: string; hostId: string; binding: string; scope: {
  bindingId: string; organizationId: string; editorUserId: string; teamId: string; config: NessieConfig; status: 'active';
}; selection: PreparedLocalInferenceSelectionAuthority; actor?: import('@nessie/schemas').AuthorizedActionContext;
  runProof: PreparedPersonalInferenceRunAuthority }
// eslint-disable-next-line no-restricted-syntax -- Ephemeral receipts; consumption rechecks durable originals.
const receipts = new WeakMap<PreparedPersonalInferenceAttempt, Prepared>()
const fingerprint = (attempt: { bindingId: string; personalAuthority: unknown; personalDelegationSnapshot: unknown;
  personalInputAuthority: unknown; requestDigest: string; runId: string },
  pin: unknown, origin: unknown) => hashJsonValue({
  bindingId: attempt.bindingId, authority: attempt.personalAuthority, delegation: attempt.personalDelegationSnapshot,
  input: attempt.personalInputAuthority, digest: attempt.requestDigest, runId: attempt.runId, pin, origin })

/** Prepare original editor, host and run proof on the app client before any root/resource lock. */
export async function preparePersonalInferenceAttempt(prisma: PrismaClient, input: {
  attemptId: string; hostId: string; config?: NessieConfig;
  humanAuthority?: HumanAuthorityAdmission;
}): Promise<PreparedPersonalInferenceAttempt | null> {
  if (!input.config) return null
  try {
    const attempt = await prisma.localInferenceAttempt.findFirst({ where: { id: input.attemptId,
      hostId: input.hostId } })
    if (!attempt) return null
    const authority = PersonalInferenceAuthoritySchema.parse(attempt.personalAuthority)
    const principal = authority.principal
    const run = await prisma.run.findUnique({ where: { id: attempt.runId } })
    const pin = PersonalInferenceRunSnapshotSchema.safeParse(run?.personalInferenceSnapshot)
    if (!run || !pin.success || pin.data.bindingId !== attempt.bindingId) return null
    const origin = await readRunAuthorityOrigin(prisma, { runId: run.id, organizationId: principal.organizationId })
    const actor = AuthorizedActionContextSchema.safeParse(origin)
    const scope = { bindingId: attempt.bindingId, organizationId: principal.organizationId,
      editorUserId: principal.ownerUserId, teamId: principal.teamId, config: input.config, status: 'active' as const }
    const selection = await prepareLocalInferenceBindingActivation(prisma, scope, {
      humanAuthority: input.humanAuthority })
    const selected = await consumeLocalInferenceBindingAuthority(prisma, scope, selection)
    const runProof = await preparePersonalInferenceRunAuthority({ actor: actor.success ? actor.data : undefined,
      organizationId: scope.organizationId, teamId: scope.teamId, ownerUserId: scope.editorUserId,
      bound: selected.entitlements.kind === 'uoa', humanAuthority: input.humanAuthority })
    const value = Object.freeze(Object.create(null)) as PreparedPersonalInferenceAttempt
    receipts.set(value, { id: attempt.id, hostId: attempt.hostId,
      binding: fingerprint(attempt, run.personalInferenceSnapshot, origin ?? null), scope, selection,
      actor: actor.success ? actor.data : undefined, runProof })
    return value
  } catch (error) {
    if (personalInferenceAuthorityIsUnavailable(error)) throw new PersonalInferenceAuthorityUnavailableError()
    return null
  }
}

export async function lockPreparedPersonalInferenceAttempt(tx: Prisma.TransactionClient,
  prepared: PreparedPersonalInferenceAttempt) {
  const retained = receipts.get(prepared)
  if (!retained) throw new Error('PERSONAL_ATTEMPT_AUTHORITY_UNAVAILABLE')
  await lockLocalInferenceSelectionAuthority(tx, retained.selection)
}

export async function consumePreparedPersonalInferenceAttempt(tx: Prisma.TransactionClient, input: {
  attemptId: string; hostId: string; prepared?: PreparedPersonalInferenceAttempt;
}) {
  const retained = input.prepared ? receipts.get(input.prepared) : null
  if (!retained || retained.id !== input.attemptId || retained.hostId !== input.hostId) return null
  const attempt = await tx.localInferenceAttempt.findUnique({ where: { id: input.attemptId } })
  const run = attempt ? await tx.run.findUnique({ where: { id: attempt.runId } }) : null
  if (!attempt || !run || retained.binding !== fingerprint(attempt, run.personalInferenceSnapshot,
    await readRunAuthorityOrigin(tx, { runId: run.id, organizationId: retained.scope.organizationId }))) return null
  const selected = await consumeLocalInferenceBindingAuthority(tx, retained.scope, retained.selection)
  const entitlements = await consumePersonalInferenceRunAuthority(tx, retained.runProof)
  return { ...selected, entitlements, actorContext: retained.actor }
}

/** Match the poller's existing bounded candidate window; an unprepared late arrival waits for the next poll. */
export async function preparePersonalInferenceAttemptCandidates(prisma: PrismaClient, input: {
  hostId: string; requestId?: string; attemptId?: string; config?: NessieConfig;
  humanAuthority?: HumanAuthorityAdmission;
}) {
  const candidates = input.attemptId ? [{ id: input.attemptId }] : await prisma.localInferenceAttempt.findMany({
    where: { hostId: input.hostId, OR: [{ state: { in: ['queued', 'leased'] } },
      ...(input.requestId ? [{ pollRequestId: input.requestId }] : [])] },
    orderBy: { createdAt: 'asc' }, select: { id: true }, take: 100,
  })
  const prepared = new Map<string, PreparedPersonalInferenceAttempt>()
  for (const candidate of candidates) {
    const receipt = await preparePersonalInferenceAttempt(prisma, { ...input, attemptId: candidate.id })
    if (receipt) prepared.set(candidate.id, receipt)
  }
  return prepared
}
