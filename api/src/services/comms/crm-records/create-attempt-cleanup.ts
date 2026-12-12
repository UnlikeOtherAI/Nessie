import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'

/** Remove expired encrypted pending intent; preserve the immutable receipt and its unresolved outcome. */
export const sweepExpiredCrmCreateChallenges = async (prisma: PrismaClient,
  input: { now?: Date; organizationId?: string } = {}): Promise<void> => {
  const now = input.now ?? new Date()
  if (input.organizationId) {
    await prisma.$executeRaw(Prisma.sql`
      UPDATE operation_receipts
      SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{pendingToken}', 'null'::jsonb, true),
          updated_at = now()
      WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT}
        AND organization_id = ${input.organizationId}::uuid
        AND expires_at <= ${now}
        AND payload->>'pendingToken' IS NOT NULL
    `)
    return
  }
  await prisma.$executeRaw(Prisma.sql`
    UPDATE operation_receipts
    SET payload = jsonb_set(COALESCE(payload, '{}'::jsonb), '{pendingToken}', 'null'::jsonb, true),
        updated_at = now()
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.COMMS_CRM_CREATE_ATTEMPT}
      AND expires_at <= ${now}
      AND payload->>'pendingToken' IS NOT NULL
  `)
}
