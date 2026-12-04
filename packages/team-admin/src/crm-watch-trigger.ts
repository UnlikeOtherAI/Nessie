import type { CommsCrmRecordWatch, Prisma } from '@prisma/client'

/** The record settings own this private rule. Its cursor and criteria stay there. */
export const syncCrmWatchTrigger = async (
  tx: Prisma.TransactionClient,
  watch: Pick<CommsCrmRecordWatch, 'id' | 'agentId' | 'target' | 'enabled'>,
) => {
  const where = { crmWatchId: watch.id }
  if (!watch.enabled || watch.target !== 'agent' || !watch.agentId) {
    await tx.agentTrigger.updateMany({ where: { ...where, enabled: true },
      data: { enabled: false, status: 'paused' } })
    return null
  }
  const state = {
    agentId: watch.agentId,
    enabled: true,
    status: 'active' as const,
  }
  return tx.agentTrigger.upsert({
    where,
    create: { ...where, type: 'event', ...state },
    update: state,
    select: { id: true, enabled: true, status: true },
  })
}
