import assert from 'node:assert/strict'
import { randomUUID, createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, FinanceNativeMutationResult } from '@nessie/schemas'
import { FinanceNativeLegalFinalizeSchema, type FinanceNativeLegalFinalize, type FinanceNativeLegalRecordCommand,
  type FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import type { FileService } from '@nessie/runtime'
import { linkTaskAttachments } from '@nessie/team-admin'
import type { financeDocumentLifecycleFor } from '../src/services/finance-native-legal/lifecycle.js'

export async function ticketStatement(prisma: PrismaClient, files: FileService, actor: AuthorizedActionContext,
  ticketId: string, statement: FinanceNativeLegalStatement) {
  const bytes = Buffer.from(JSON.stringify(statement, null, 2) + '\n')
  const organizationId = actor.tenant.organizationId
  const { attachment } = await files.store({
    organizationId, uploaderId: actor.actor.actorId,
    attribution: {
      organizationId, teamId: actor.tenant.teamId!, userId: actor.actor.actorId,
      actorId: actor.actor.actorId, actorType: actor.actor.actorType, uoaIdentity: actor.actionContext.uoaIdentity
    },
    scope: { teamId: actor.tenant.teamId! }, filename: 'evidence.json', mime: 'application/json', body: Readable.from([bytes]),
  })
  const linked = await linkTaskAttachments(prisma,{organizationId, teamId:actor.tenant.teamId!,
    userId:actor.actor.actorId,isOrganizationAdmin:false},{taskId:ticketId,attachmentIds:[attachment.id]})
  assert.ok('attachments' in linked && linked.attachments.some(item => item.id === attachment.id))
  return { attachmentId: attachment.id, source: { kind: 'ticket' as const, id: ticketId }, sha256: createHash('sha256').update(bytes).digest('hex') }
}

export async function finalizeFixtureInvoice(args: {
  lifecycle: ReturnType<typeof financeDocumentLifecycleFor>
  files: FileService; prisma: PrismaClient; actor: AuthorizedActionContext; ledgerId: string; documentId: string
  ticketId?: string; issueDate?: string; kind?: 'invoice' | 'credit'
  availabilityOccurredAt?: string
  beforeFinalize?: (command: FinanceNativeLegalFinalize) => Promise<void>
  finalizeVia?: (command: FinanceNativeLegalFinalize) => Promise<FinanceNativeMutationResult>
  recordVia?: (command: FinanceNativeLegalRecordCommand) => Promise<FinanceNativeMutationResult>
  format?: 'pdf' | 'html'
  locale?: 'en-GB' | 'cs-CZ'
  artifactReceipt?: Awaited<ReturnType<ReturnType<typeof financeDocumentLifecycleFor>['artifacts']['prepare']>>
}) {
  const { actor, files, prisma, ledgerId, documentId, lifecycle } = args, kind = args.kind ?? 'invoice'
  const query = { ledgerId, documentId, kind }
  const ticketId = args.ticketId ?? (await prisma.task.create({
    data: {
      organizationId: actor.tenant.organizationId,
      teamId: actor.tenant.teamId!, title: 'Customer availability evidence'
    }
  })).id
  const saved = await lifecycle.readPreparation(actor, query)
  const receipt = args.artifactReceipt ?? await lifecycle.artifacts.prepare(actor, {
    ...query, format: args.format ?? 'html', locale: args.locale ?? 'en-GB',
  })
  assert.equal(receipt.documentId, documentId)
  const artifact = { id: receipt.artifactId, version: receipt.documentVersion, sha256: receipt.sha256 }
  const submit = async (statement: FinanceNativeLegalStatement) => {
    const evidence = await ticketStatement(prisma, files, actor, ticketId, statement)
    const input = { contractVersion: 1 as const, key: randomUUID(), ledgerId, statement, evidence,
      expectedAttemptRevision: 0 }
    return { input, record: args.recordVia ? await args.recordVia(input) : await lifecycle.record(actor, input) }
  }
  const availability = await submit({
    kind: 'availability', target: saved.preparation.target, artifact,
    attemptId: randomUUID(), recipient: { economicDebtorHash: saved.economicDebtorHash, destination: 'accounts@example.invalid' },
    method: 'recipient_availability', outcome: 'recipient_available',
    occurredAt: args.availabilityOccurredAt ?? saved.issueDate + 'T00:00:00.000Z',
    plannedFor: null, observation: 'The recipient confirmed receiving this numbered document.'
  })
  if (saved.issuingCountryCode === 'CZ' && saved.responsibilityReference && saved.state.responsibilities.status !== 'recorded') {
    for (const role of ['transaction_responsible', 'accounting_entry_responsible'] as const) {
      await submit({
        kind: 'responsibility', target: saved.preparation.target, referenceId: saved.responsibilityReference,
        role, subject: saved.responsibleSubject, signature: 'authenticated_application_record', declaration: 'accepted',
        statement: 'Accept responsibility for the referenced transaction.'
      })
    }
  }
  const state = await lifecycle.readState(actor, { ledgerId, target: saved.preparation.target })
  const responsibilityRecordIds = saved.issuingCountryCode === 'CZ'
    ? [state.responsibilities.transactionRecordId!, state.responsibilities.accountingRecordId!] : []
  const command = {
    contractVersion: 1 as const, key: randomUUID(), ledgerId, documentKind: kind,
      preparedCommand: saved.preparedCommand,
    preparation: saved.preparation, artifact, availabilityRecordIds: [availability.record.receipt.resultId],
    responsibilityRecordIds, expectedLegalSequence: state.legalSequence
  }
  await args.beforeFinalize?.(FinanceNativeLegalFinalizeSchema.parse(command))
  const result = args.finalizeVia ? await args.finalizeVia(FinanceNativeLegalFinalizeSchema.parse(command))
    : await lifecycle.finalize(actor, command)
  assert.equal(result.receipt.resultId, documentId)
  return { ...result, command, availability, artifact: receipt, ticketId }
}
