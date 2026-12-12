import type { Prisma } from '@prisma/client'

export async function lockPayrollBook(
  tx: Prisma.TransactionClient, { organizationId, teamId }: { organizationId: string; teamId: string },
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'payroll:' + organizationId + ':' + teamId},0))`
}
