import type { ApiClient } from '@nessie/client-core'
import { FINANCE_NATIVE_API_BASE as base } from '@nessie/schemas/finance-native-transport'
import type { FinanceNativeLegalFinalize, FinanceNativeLegalRecordCommand } from '@nessie/schemas/finance-native-legal'
import type { FinanceInvoiceLocale } from '@nessie/schemas/finance-invoice-appearance'
import type { NativeActionKind } from '../finance-native-actions/contracts'
import { preparationAction } from '../finance-native-actions/model'
import { parseNativeMutation } from '../finance-native-actions/contracts'
import { nativeCommandHash, sha256Hex } from '../finance-native-actions/gateway'
import { runInTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { readExportBytes, saveDownloadBlob } from '../../lib/uploads'
import { withQueryParams } from '../../lib/url'
import { NativePreparationArtifactSchema, NativePreparationPageSchema, NativePreparationSchema,
  type NativePreparationArtifact } from './contracts'
import { samePreparationValue } from './model'

export const preparationInventoryPath = (kind: NativeActionKind) =>
  '/finance/live/' + (kind === 'invoice' ? 'invoices' : 'credits') + '/preparations'
export const preparationPath = (kind: NativeActionKind, documentId: string) =>
  preparationInventoryPath(kind) + '/' + encodeURIComponent(documentId)
export type PreparationOrigin = { draftId: string } | { originalInvoiceId: string }

export const listPreparations = async (api: ApiClient, ledgerId: string, kind: NativeActionKind,
  origin?: PreparationOrigin, cursor?: string, limit = 25, state?: 'prepared') =>
  NativePreparationPageSchema.parse(await api.get(withQueryParams(base + '/preparations', {
    ledgerId, kind, limit, ...origin, state, cursor,
  })))

export const readPreparation = async (api: ApiClient, { ledgerId, kind, documentId, organizationId, teamId }: {
  ledgerId: string; kind: NativeActionKind; documentId: string; organizationId?: string; teamId?: string;
}) => {
  const detail = NativePreparationSchema.parse(await api.get(
    withQueryParams(base + '/preparations/' + encodeURIComponent(documentId), { ledgerId, kind }),
  ))
  const { preparedCommand: command, preparation: { target, operationId }, state } = detail
  if (target.documentId !== documentId || target.documentKind !== kind || command.ledgerId !== ledgerId
    || command.issuer.organizationId !== organizationId || command.issuer.teamId !== teamId
    || (kind === 'invoice') !== ('draftId' in command)
    || !samePreparationValue(state.target, target) || state.preparationOperationId !== operationId
    || detail.artifacts.some(artifact => artifact.documentId !== documentId
      || artifact.documentVersion !== target.version)
    || detail.preparation.inputHash !== await nativeCommandHash(preparationAction(kind), command))
    throw new Error('Preparation scope mismatch')
  return detail
}
export const recordLegalEvidence = async (api: ApiClient, command: FinanceNativeLegalRecordCommand) =>
  parseNativeMutation(await api.post(base + '/legal/records', command))
export const finalizePreparation = async (api: ApiClient, command: FinanceNativeLegalFinalize) =>
  parseNativeMutation(await api.post(base + '/legal/finalize', command))

export const createArtifact = async (api: ApiClient, input: { ledgerId: string; documentId: string;
  kind: NativeActionKind; locale?: FinanceInvoiceLocale; format: 'pdf' | 'html' }) => {
  const artifact = NativePreparationArtifactSchema.parse(await api.post(base + '/artifacts/prepare', input))
  if (artifact.documentId !== input.documentId || artifact.format !== input.format)
    throw new Error('Artifact scope mismatch')
  return artifact
}
export async function downloadArtifact({ ledgerId, kind, artifact, filename, token, context, canUse }: {
  ledgerId: string; kind: NativeActionKind; artifact: NativePreparationArtifact; filename: string;
  token: string | null; context: TeamContentContext; canUse: () => boolean;
}) {
  const { documentId, artifactId, format } = artifact
  const path = withQueryParams(base + '/artifacts/download', {
    ledgerId, kind, documentId, artifactId, format, disposition: 'download',
  })
  const bytes = Uint8Array.from(await readExportBytes(path, token, artifact.byteLength, context))
  if (bytes.length !== artifact.byteLength || await sha256Hex(bytes) !== artifact.sha256 || !canUse())
    throw new Error('Artifact unavailable')
  await runInTeamContent(context, () => saveDownloadBlob(new Blob([bytes],
    { type: format === 'pdf' ? 'application/pdf' : 'text/html' }), filename, context))
}
