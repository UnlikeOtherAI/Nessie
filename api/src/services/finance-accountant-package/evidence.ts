import type { LegalFact } from '../finance-native-legal/state.js'
import type { FinanceDraftEvidenceSource } from '@nessie/schemas'
import type { Prisma } from '@prisma/client'
import type { AccountantSource } from '@nessie/schemas/finance-cash-reports'

export type PackageScope = {
  organizationId: string
  teamId: string
  entityKey?: string
  entityId?: string | null
}
export type Period = { since: string; until: string }
export type EvidenceRow = { id: string } & Record<string, unknown>
export type Original = {
  source: 'receipts' | 'statements'; id: string; filename: string; mime: string; hash: string
}
export type DocumentFile = { source: 'invoices' | 'credits'; id: string; attachmentId: string;
  pin: { source: FinanceDraftEvidenceSource; storageKey: string; sizeBytes: string } }
export type DocumentFact = { source: 'invoices' | 'credits'; id: string; fact: LegalFact }
export type Gap = { source: AccountantSource | 'period'; reason: string; id?: string; field?: string; requirement?: string }
export type PackageEvidence = {
  scope: PackageScope; period: Period; capturedAt: string; timezone: string
  documentFiles: DocumentFile[]; documentFacts: DocumentFact[]; boundaries: Record<string, unknown>
  rows: Record<AccountantSource, EvidenceRow[]>; gaps: Gap[]; originals: Original[]
}
export const emptyEvidence = (scope: PackageScope, period: Period,
  capturedAt: Date, timezone: string): PackageEvidence =>
  ({ scope, period, capturedAt: capturedAt.toISOString(), timezone, boundaries: {},
    documentFiles: [], documentFacts: [], originals: [], gaps: [],
    rows: { accounts: [], movements: [], receipts: [], statements: [], bankLines: [], payables: [], journal: [],
      trialBalance: [], invoices: [], credits: [] } })
export type ReadDb = Prisma.TransactionClient
