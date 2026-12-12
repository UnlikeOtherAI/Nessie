import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { FinanceNativeLegalSource, FinanceNativeLegalStatement } from '@nessie/schemas/finance-native-legal'
import type { FinanceNativeTransaction } from '../finance-native-core/index.js'
import type { PreparedLegalEvidence } from './evidence.js'

/** Supplied only by the mailbox transport that retains the server's response. */
export type FinanceSmtpReceiptEvidence = {
  prepareSmtpReceiptEvidence(db: PrismaClient, actor: AuthorizedActionContext, source: FinanceNativeLegalSource,
    statement: FinanceNativeLegalStatement): Promise<PreparedLegalEvidence>
  fenceSmtpReceiptEvidence(context: FinanceNativeTransaction, source: FinanceNativeLegalSource,
    statement: FinanceNativeLegalStatement): Promise<void>
  readSmtpReceiptEvidence(db: Prisma.TransactionClient, actor: AuthorizedActionContext,
    source: FinanceNativeLegalSource,
    statement: FinanceNativeLegalStatement): Promise<void>
}
export const isSmtpLegalSource = (source: { source: { kind: string } }) => source.source.kind === 'smtp_receipt'
