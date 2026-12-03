import type { Prisma, PrismaClient } from '@prisma/client'
import { localTicketSessionsInTransaction } from '@nessie/executor-manage'
import type { TicketWorkCodingScope } from './ticket-work-coding-scope.js'

export { unconfirmedSession, type TicketSession } from '@nessie/executor-manage'

export const localTicketSessions = (prisma: PrismaClient, scope: TicketWorkCodingScope,
  bindingAvailable: (tx: Prisma.TransactionClient) => Promise<boolean>) => prisma.$transaction(async tx =>
    await bindingAvailable(tx) ? localTicketSessionsInTransaction(tx, scope) : null)
