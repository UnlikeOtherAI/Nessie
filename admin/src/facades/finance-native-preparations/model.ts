import { canonicalExecutorJson, type FinanceDraftEvidenceSource, type FinanceNativeAction, type FinanceNativeReceipt } from '@nessie/schemas'
import { FINANCE_NATIVE_RENDER_VERSION } from '@nessie/schemas/finance-invoice-appearance'
import { FinanceNativeLegalFinalizeSchema, FinanceNativeLegalRecordCommandSchema, FinanceNativeLegalStatementSchema,
  type FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import type { FinanceFactGroup, FinanceFormModel } from '../../lib/interface/catalogue.generated'
import { nativeCommandHash, sha256Hex } from '../finance-native-actions/gateway'
import type { NativePreparation, NativePreparationArtifact } from './contracts'

type Text = (key: string, options?: Record<string, string>) => string
type Availability = Extract<FinanceNativeLegalStatement, { kind: 'availability' }>
type Responsibility = Extract<FinanceNativeLegalStatement, { kind: 'responsibility' }>
export type ResponsibilityRole = Responsibility['role']
export type ResponsibilityDraft = { statement: string; role?: ResponsibilityRole }
export const artifactReference = ({ artifactId, documentVersion, sha256 }: NativePreparationArtifact) =>
  ({ id: artifactId, version: documentVersion, sha256 })
export const samePreparationValue = (left: unknown, right: unknown) =>
  canonicalExecutorJson(left) === canonicalExecutorJson(right)

export const responsibilityStatement = (detail: NativePreparation, role: ResponsibilityRole, statement: string) =>
  FinanceNativeLegalStatementSchema.parse({ kind: 'responsibility', target: detail.preparation.target,
    referenceId: detail.responsibilityReference, subject: detail.responsibleSubject, role,
    signature: 'authenticated_application_record', declaration: 'accepted', statement: statement.trim() })

export function availabilityTemplate(detail: NativePreparation, artifact: NativePreparationArtifact,
  attemptId: string) {
  return { kind: 'availability', target: detail.preparation.target, artifact: artifactReference(artifact),
    attemptId, recipient: { economicDebtorHash: detail.economicDebtorHash, destination: '' },
    method: '', outcome: '', occurredAt: null, plannedFor: null, observation: '' }
}
const availabilityMethods = [
  'existing_transmission', 'recipient_availability', 'reasonable_recipient_effort', 'planned',
] as const

export function statementCanBeRecorded(detail: NativePreparation, statement: FinanceNativeLegalStatement,
  signedResponsibilityProposal = false) {
  if (!samePreparationValue(statement.target, detail.preparation.target)) return false
  if (detail.state.lifecycle === 'issued' && !(signedResponsibilityProposal && statement.kind === 'responsibility'))
    return false
  if (statement.kind === 'availability') return availabilityMethods.some(method => method === statement.method)
    && statement.recipient.economicDebtorHash === detail.economicDebtorHash
    && detail.artifacts.some(artifact => artifact.format === 'pdf'
      && artifact.renderVersion === FINANCE_NATIVE_RENDER_VERSION
      && samePreparationValue(artifactReference(artifact), statement.artifact))
  if (statement.kind === 'responsibility') return detail.issuingCountryCode === 'CZ'
    && statement.subject === detail.responsibleSubject && statement.referenceId === detail.responsibilityReference
  return false
}

export async function readStatement(bytes: Uint8Array<ArrayBuffer>) {
  const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  return { statement: FinanceNativeLegalStatementSchema.parse(value), sha256: await sha256Hex(bytes) }
}

/** A repeated exact intent keeps its key through reloads, even if the first response was lost. */
async function stableKey(subject: string, action: FinanceNativeAction, intent: Record<string, unknown>) {
  const hash = await nativeCommandHash(action, { subject, intent })
  return hash.slice(0, 8) + '-' + hash.slice(8, 12) + '-4' + hash.slice(13, 16) + '-8'
    + hash.slice(17, 20) + '-' + hash.slice(20, 32)
}

export function recordAction(detail: NativePreparation, statement: FinanceNativeLegalStatement): FinanceNativeAction {
  const kind = detail.preparation.target.documentKind
  if (statement.kind === 'availability') return kind === 'invoice' ? 'invoice.availability.record' : 'credit.availability.record'
  if (statement.kind === 'responsibility')
    return kind === 'invoice' ? 'invoice.responsibility.record' : 'credit.responsibility.record'
  throw new Error('Unsupported evidence statement')
}

function previousAttempt(detail: NativePreparation, statement: Availability) {
  return detail.state.records.reduce<(typeof detail.state.records)[number] | undefined>((latest, record) =>
    record.statement.kind === 'availability' && record.statement.attemptId === statement.attemptId
      && (!latest || latest.revision < record.revision) ? record : latest, undefined)
}

export async function legalRecordCommand(detail: NativePreparation, statement: FinanceNativeLegalStatement,
  evidence: { attachmentId: string; source: FinanceDraftEvidenceSource; sha256: string }) {
  if (!statementCanBeRecorded(detail, statement)) throw new Error('Invalid original evidence')
  const previous = statement.kind === 'availability' ? previousAttempt(detail, statement) : undefined
  const last = previous?.statement
  if (previous && last?.kind === 'availability') {
    if (samePreparationValue(last, statement) || !['failed', 'unknown'].includes(last.outcome)
      || statement.kind !== 'availability' || last.method !== statement.method
      || !samePreparationValue(last.artifact, statement.artifact)
      || !samePreparationValue(last.recipient, statement.recipient)) throw new Error('Recorded evidence')
  }
  const intent = { contractVersion: 1, ledgerId: detail.preparedCommand.ledgerId, statement, evidence,
    expectedAttemptRevision: previous?.revision ?? 0 }
  const action = recordAction(detail, statement)
  return FinanceNativeLegalRecordCommandSchema.parse({ ...intent,
    key: await stableKey(detail.responsibleSubject, action, intent) })
}

export function finalizationCandidate(detail: NativePreparation, recordId: string) {
  if (detail.state.lifecycle === 'issued') return
  const record = detail.state.records.find(row => row.id === recordId)
  const statement = record?.statement
  if (!record || statement?.kind !== 'availability' || previousAttempt(detail, statement)?.id !== recordId
    || !['transmitted', 'recipient_available'].includes(statement.outcome)
    || statement.occurredAt?.slice(0, 10) !== detail.issueDate || !statementCanBeRecorded(detail, statement)) return
  const roles = detail.state.responsibilities
  const roleIds = detail.issuingCountryCode === 'CZ' ? [roles.transactionRecordId, roles.accountingRecordId] : []
  if (roleIds.some(id => id === null)) return
  return { artifact: statement.artifact, availabilityRecordIds: [recordId],
    responsibilityRecordIds: roleIds.filter((id): id is string => id !== null) }
}

export async function legalFinalizeCommand(detail: NativePreparation, recordId: string) {
  const evidence = finalizationCandidate(detail, recordId)
  if (!evidence) throw new Error('Issuance requires original evidence')
  const { preparedCommand, preparation } = detail
  const documentKind = preparation.target.documentKind
  const intent = { ...evidence, contractVersion: 1, ledgerId: preparedCommand.ledgerId, documentKind,
    preparation, preparedCommand, expectedLegalSequence: detail.state.legalSequence }
  return FinanceNativeLegalFinalizeSchema.parse({ ...intent,
    key: await stableKey(detail.responsibleSubject, documentKind === 'invoice' ? 'invoice.issue' : 'credit.issue', intent) })
}

export async function requireOperationReceipt(receipt: FinanceNativeReceipt, action: FinanceNativeAction,
  command: { key: string; ledgerId: string }, resultId?: string) {
  if (receipt.action !== action || receipt.key !== command.key || receipt.ledgerId !== command.ledgerId
    || receipt.inputHash !== await nativeCommandHash(action, command)
    || (resultId && receipt.resultId !== resultId)) throw new Error('Operation receipt mismatch')
}

export const evidenceFacts = (statement: FinanceNativeLegalStatement, t: Text): FinanceFactGroup => {
  if (statement.kind === 'availability') return { id: 'availability', title: t('preparation.observationTitle'), facts: [
    { label: t('preparation.method'), value: t('preparation.methods.' + statement.method) },
    { label: t('preparation.outcome'), value: t('preparation.outcomes.' + statement.outcome) },
    { label: t('preparation.destination'), value: statement.recipient.destination },
    { label: t(statement.occurredAt ? 'preparation.occurredAt' : 'preparation.plannedFor'),
      value: statement.occurredAt ?? statement.plannedFor ?? t('notRecorded') },
    { label: t('preparation.statement'), value: statement.observation },
  ] }
  if (statement.kind === 'responsibility') return { id: 'responsibility', title: t('preparation.responsibilityTitle'), facts: [
    { label: t('preparation.role'), value: t('preparation.roles.' + statement.role) },
    { label: t('preparation.statement'), value: statement.statement },
  ] }
  return { id: 'retention', title: t('preparation.retention'), facts: [
    { label: t('fields.reason'), value: t('preparation.retentionReasons.' + statement.reason) },
    { label: t('preparation.occurredAt'), value: statement.occurredAt },
    ...(statement.retainThrough ? [{ label: t('fields.retentionExtensionThrough'), value: statement.retainThrough }] : []),
    ...(statement.settlementPeriodEnd ? [{ label: t('fields.accountingPeriodEnd'), value: statement.settlementPeriodEnd }]
      : []),
    { label: t('preparation.statement'), value: statement.explanation },
  ] }
}
export const responsibilityForm = (role: ResponsibilityRole | undefined, statement: string,
  choices: readonly ResponsibilityRole[], t: Text): FinanceFormModel => ({
  title: t('preparation.responsibilityTitle'), submitLabel: t('preparation.downloadDeclaration'), fields: [
    { id: 'role', label: t('preparation.role'), control: 'choice', value: role ?? '', required: true,
      options: choices.map(id => ({ id, label: t('preparation.roles.' + id) })) },
    { id: 'statement', label: t('preparation.statement'), control: 'statement', value: statement,
      required: true, options: [] },
  ],
})
