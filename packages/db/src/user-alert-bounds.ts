import type { Prisma } from '@prisma/client'

/**
 * Every arm of the bell predicate names its tenant, so no relation filter is
 * a question about every organisation's rows: the resource's own
 * `organizationId` where it has one, and otherwise this — the resource must
 * carry one of the reader's own alert rows in this organisation. That is
 * always true of the row being tested, so it never changes who sees what; it
 * turns "every errored trigger anywhere" into "triggers this reader has an
 * alert about" (an `IN` over `user_alerts (organization_id, user_id, …)`).
 */
export const readerAlertsWhere = (reader: { organizationId: string; userId: string }):
Prisma.UserAlertListRelationFilter => ({
  some: { organizationId: reader.organizationId, userId: reader.userId },
})
