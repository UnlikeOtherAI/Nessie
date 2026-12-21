export type UsageRow = {
  attachmentId: string | null
  operation: string
  organizationId: string
  projectId: string | null
  teamId: string | null
  spaceId: string | null
  uploaderId: string | null
  deltaBytes: bigint
}

/** The delete path looks up the attachment's most recent store or move, independently of thumbnail charges. */
export const currentCharge = (events: UsageRow[]) => async ({ where }: {
  where: { attachmentId: string; organizationId: string; operation: { in: string[] } }
}) => {
  const charge = events.findLast(event => event.attachmentId === where.attachmentId
    && event.organizationId === where.organizationId && where.operation.in.includes(event.operation))
  if (!charge) return null
  const { projectId, teamId, spaceId, uploaderId } = charge
  return { projectId, teamId, spaceId, uploaderId }
}
