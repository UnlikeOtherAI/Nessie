import { createHash, randomUUID } from 'node:crypto'
import { channelInTeamWhere } from '@nessie/db'
import { captureActorAuthorityReference, matchesActorAuthorityReference, type AuthorizedActionContext } from '@nessie/schemas'
import { FinanceNativeSourceBindingSchema, FinanceNativeSourceSchema, type FinanceNativeSource,
  type FinanceNativeSourceBinding, type FinanceNativeSourceSelection } from '@nessie/schemas/finance-native-source'
import { isConsumedSourceSink, isChosenConsumedSourceSink, type AdmittedSourceVersion, type ConsumedSourceSink } from './consumed-source-sink.js'
import { consumeActorHumanAuthority } from './actor-human-authority.js'
import { soleReaderOfChannel } from './disclosure-reply-basis.js'
import { financeNativeSourceRequirement, loadFinanceNativeSourceEvidence, nativeSourceFailure,
  type FinanceNativeSourceDb } from './finance-native-source-evidence.js'

export { FinanceNativeSourceError, loadFinanceNativeSourceEvidence } from './finance-native-source-evidence.js'
declare const deliveryBrand: unique symbol
/** Process-local source evidence plus the original canonical business-admission closure. Never JSON authority. */
export type FinanceNativeSourceDelivery = { readonly [deliveryBrand]: true }
type Delivery = { source: FinanceNativeSource; version: AdmittedSourceVersion;
  consumeAuthority: (db: FinanceNativeSourceDb) => Promise<AuthorizedActionContext>
  sink?: ConsumedSourceSink; retired: boolean }
const deliveries = new WeakMap<FinanceNativeSourceDelivery, Delivery>()
const consumed = new WeakMap<ConsumedSourceSink, Map<string, FinanceNativeSourceDelivery>>()
// JSONB may reorder every object key. Source identity depends on values, never storage key order.
const sourceJson = (value: unknown): string => {
  if (Array.isArray(value)) return '[' + value.map(sourceJson).join(',') + ']'
  if (value && typeof value === 'object') return '{' + Object.entries(value).filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, v]) => JSON.stringify(key) + ':' + sourceJson(v)).join(',') + '}'
  return JSON.stringify(value) ?? 'null'
}
const hash = (value: unknown) => createHash('sha256').update(sourceJson(value)).digest('hex')
const same = (left: unknown, right: unknown) => hash(left) === hash(right)

/** Caller supplies actual runtime routing; the canonical access service validates the persisted run. */
export const financeNativeSourceBinding = (
  actor: AuthorizedActionContext, runId: string,
): FinanceNativeSourceBinding => {
  const agentId = actor.actionContext.agentId ?? (actor.actor.actorType === 'agent' ? actor.actor.actorId : null)
  const sponsorUserId = actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId
  return FinanceNativeSourceBindingSchema.parse({ organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId, sponsorUserId, original: captureActorAuthorityReference(actor), runId, agentId,
    toolId: actor.actionContext.toolId, destination: { kind: 'run_context',
      channelId: actor.actionContext.channelId, threadId: actor.actionContext.threadId } })
}
const bindingMatches = (saved: FinanceNativeSourceBinding, current: FinanceNativeSourceBinding): boolean =>
  same({ ...saved, original: captureActorAuthorityReference(saved.original) },
    { ...current, original: captureActorAuthorityReference(current.original) })

const assertDestination = async (db: FinanceNativeSourceDb, binding: FinanceNativeSourceBinding,
  sink: ConsumedSourceSink): Promise<void> => {
  const channel = await db.channel.findFirst({ where: { id: binding.destination.channelId,
    organizationId: binding.organizationId, deletedAt: null, AND: [channelInTeamWhere(binding.teamId, null)] },
  select: { organizationId: true, dmKey: true, systemChannelType: true,
    members: { select: { userId: true }, take: 2 } } })
  if (!channel) return nativeSourceFailure('destination_denied')
  const requester = isChosenConsumedSourceSink(sink) ? sink.requester() : null
  if (!requester) {
    if (soleReaderOfChannel(channel) !== binding.sponsorUserId) return nativeSourceFailure('destination_denied')
    return
  }
  if (requester.userId !== binding.sponsorUserId || !requester.scopeKeys.has('user:' + binding.sponsorUserId))
    return nativeSourceFailure('destination_denied')
  const run = await db.run.findFirst({ where: { id: binding.runId, triggerMessageId: requester.messageId,
    triggerMessage: { userId: binding.sponsorUserId, agentId: null, role: 'user', deletedAt: null,
      threadId: binding.destination.threadId } }, select: { id: true } })
  if (!run) return nativeSourceFailure('destination_denied')
}

/** Internal source service seam. consumeAuthority MUST be PreparedFinanceNativeAccess.consume for this requirement.
 * It is consumed here and at every delivery/provider boundary; no ready flag or human receipt id is accepted.
 */
export const createFinanceNativeSourceDelivery = async (db: FinanceNativeSourceDb, input: {
  binding: FinanceNativeSourceBinding; requirement: FinanceNativeSource['requirement'];
  selection: FinanceNativeSourceSelection;
  consumeAuthority: (db: FinanceNativeSourceDb) => Promise<AuthorizedActionContext>;
}): Promise<FinanceNativeSourceDelivery> => {
  const actor = await input.consumeAuthority(db)
  const admitted = await consumeActorHumanAuthority(db, actor)
  if (admitted.status !== 'allowed') return nativeSourceFailure('retired')
  const binding = FinanceNativeSourceBindingSchema.parse(input.binding)
  if (!bindingMatches(binding, financeNativeSourceBinding(actor, binding.runId))) return nativeSourceFailure('mismatch')
  const evidence = await loadFinanceNativeSourceEvidence(db, {
    organizationId: binding.organizationId, teamId: binding.teamId,
  }, input.selection)
  if (evidence.kind === 'operation_receipt' && evidence.access === 'original_action') {
    const humanSubject = actor.actionContext.uoaIdentity?.subject
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId)
    const agentId = actor.actionContext.agentId ?? (actor.actor.actorType === 'agent' ? actor.actor.actorId : null)
    if (evidence.receipt.actor.humanSubject !== humanSubject || evidence.receipt.actor.agentId !== agentId)
      return nativeSourceFailure('mismatch')
  }
  if (!same(input.requirement, financeNativeSourceRequirement(evidence))) return nativeSourceFailure('mismatch')
  const source = FinanceNativeSourceSchema.parse({ contractVersion: 1, admissionId: randomUUID(), binding,
    requirement: input.requirement, evidence })
  const version: AdmittedSourceVersion = { kind: 'finance_native', id: 'finance-native:' + source.admissionId,
    version: '1', hash: hash(source), financeNative: source }
  const receipt = Object.freeze({}) as FinanceNativeSourceDelivery
  deliveries.set(receipt, { source, version, consumeAuthority: input.consumeAuthority, retired: false })
  return receipt
}
const evidenceSelection = (saved: FinanceNativeSource['evidence']): FinanceNativeSourceSelection =>
  saved.kind === 'operation_receipt'
    ? { kind: saved.kind, ledgerId: saved.ledgerId, key: saved.key, action: saved.action, access: saved.access }
    : saved.kind === 'document'
    ? { kind: saved.kind, ledgerId: saved.ledgerId, documentId: saved.documentId }
    : saved.kind === 'issuer_configuration' ? { kind: saved.kind, ledgerId: saved.ledgerId,
      issuerId: saved.issuerId, version: saved.version }
      : { kind: saved.kind, ledgerId: saved.ledgerId, mode: saved.mode, throughSequence: saved.throughSequence }
const assertEvidence = async (db: FinanceNativeSourceDb, state: Delivery): Promise<void> => {
  const selection = evidenceSelection(state.source.evidence)
  const evidence = await loadFinanceNativeSourceEvidence(db, state.source.binding, selection)
  if (!same(evidence, state.source.evidence)) return nativeSourceFailure('source_changed')
}
const check = async (db: FinanceNativeSourceDb, receipt: FinanceNativeSourceDelivery,
  binding: FinanceNativeSourceBinding, sink?: ConsumedSourceSink): Promise<Delivery> => {
  const state = deliveries.get(receipt)
  if (!state) return nativeSourceFailure('unrepresentable')
  if (state.retired) return nativeSourceFailure('retired')
  try {
    if (!bindingMatches(state.source.binding, binding)) return nativeSourceFailure('mismatch')
    const actor = await state.consumeAuthority(db)
    const admitted = await consumeActorHumanAuthority(db, actor)
    if (admitted.status !== 'allowed' || !bindingMatches(state.source.binding,
      financeNativeSourceBinding(actor, state.source.binding.runId))) return nativeSourceFailure('retired')
    await assertEvidence(db, state)
    if (sink) {
      if (!isConsumedSourceSink(sink)) return nativeSourceFailure('unrepresentable')
      await assertDestination(db, state.source.binding, sink)
    }
    return state
  } catch (error) { state.retired = true; throw error }
}
/** Stamp before any content, diagnostic, preview or retained result can enter the run. */
export const consumeFinanceNativeSourceDelivery = async (db: FinanceNativeSourceDb,
  receipt: FinanceNativeSourceDelivery, sink: ConsumedSourceSink, binding: FinanceNativeSourceBinding,
): Promise<AdmittedSourceVersion> => {
  const state = await check(db, receipt, binding, sink)
  if (state.sink && state.sink !== sink) {
    state.retired = true
    return nativeSourceFailure('mismatch')
  }
  sink.add({ scopeType: 'user', scopeId: state.source.binding.sponsorUserId })
  if (!sink.recordAdmittedVersion || !sink.admittedVersions) return nativeSourceFailure('unrepresentable')
  sink.recordAdmittedVersion(state.version)
  state.sink = sink
  const held = consumed.get(sink) ?? new Map<string, FinanceNativeSourceDelivery>()
  held.set(state.version.id, receipt); consumed.set(sink, held)
  await recheckFinanceNativeSourceDelivery(db, receipt, binding)
  return structuredClone(state.version)
}
/** The API's synchronous default guard still rejects absent, fabricated, unconsumed or mismatched receipts. */
export const hasConsumedFinanceNativeSourceDelivery = (receipt: FinanceNativeSourceDelivery | undefined,
  actor: AuthorizedActionContext): boolean => {
  try {
    const state = receipt && deliveries.get(receipt)
    return Boolean(state && !state.retired && state.sink && isConsumedSourceSink(state.sink)
      && matchesActorAuthorityReference(state.source.binding.original, actor)
      && bindingMatches(state.source.binding, financeNativeSourceBinding(actor, state.source.binding.runId)))
  } catch { return false }
}
/** Bind a consumed receipt to the actual reader selector; UUID spelling is not a new identity. */
export const matchesConsumedFinanceNativeSourceSelection = (receipt: FinanceNativeSourceDelivery | undefined,
  actor: AuthorizedActionContext, selection: FinanceNativeSourceSelection): boolean => {
  if (!hasConsumedFinanceNativeSourceDelivery(receipt, actor)) return false
  const state = receipt && deliveries.get(receipt)
  if (!state) return false
  const normalize = (value: FinanceNativeSourceSelection) => Object.fromEntries(Object.entries(value).map(([key, v]) =>
    [key, ['ledgerId', 'documentId', 'issuerId', 'key'].includes(key) && typeof v === 'string' ? v.toLowerCase() : v]))
  return same(normalize(evidenceSelection(state.source.evidence)), normalize(selection))
}
export const retireFinanceNativeSourceDelivery = (receipt: FinanceNativeSourceDelivery): void => {
  const state = deliveries.get(receipt)
  if (state) state.retired = true
}
export const recheckFinanceNativeSourceDelivery = async (db: FinanceNativeSourceDb,
  receipt: FinanceNativeSourceDelivery, binding: FinanceNativeSourceBinding,
  requirement?: { resourceType: string; action: string },
): Promise<void> => {
  const state = await check(db, receipt, binding)
  try {
    const sink = state.sink
    if (!sink || !isConsumedSourceSink(sink) || !sink.list().some(scope =>
      scope.scopeType === 'user' && scope.scopeId === state.source.binding.sponsorUserId)
      || !sink.admittedVersions?.().some(version => same(version, state.version)))
      return nativeSourceFailure('unrepresentable')
    if (requirement && !same(requirement, state.source.requirement)) return nativeSourceFailure('mismatch')
    await assertDestination(db, binding, sink)
    // Destination/policy reads may wait. Current snapshots must survive the final generation check too.
    await assertEvidence(db, state)
  } catch (error) { state.retired = true; throw error }
}
/** A saved version is provenance, not a renewed grant. Reopening requires the very consumed original. */
export const revalidateConsumedFinanceNativeSource = async (db: FinanceNativeSourceDb,
  sink: ConsumedSourceSink, version: AdmittedSourceVersion, binding: FinanceNativeSourceBinding,
): Promise<void> => {
  const receipt = consumed.get(sink)?.get(version.id)
  const state = receipt && deliveries.get(receipt)
  if (!receipt || !state || !same(version, state.version)) return nativeSourceFailure('unrepresentable')
  await recheckFinanceNativeSourceDelivery(db, receipt, binding)
}
