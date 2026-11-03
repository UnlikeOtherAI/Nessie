import type { Prisma } from '@prisma/client'

/**
 * Prisma evaluates a relation filter on a `UserAlert` arm as an uncorrelated
 * `IN (SELECT id FROM <resource> WHERE …)`. Under the predicate's big `OR`,
 * Postgres builds each such subquery in full, once, before testing a single
 * alert row — so a subquery with no tenant in it reads every organisation's
 * rows on every bell poll. Every arm therefore bounds its resource by tenant:
 * by the resource's own `organizationId` where it has one, and otherwise by
 * this: the resource must carry one of the reader's own alert rows in this
 * organisation. That is always true of the row being tested, so it never
 * changes who sees what; it only lets the subquery start from the reader's
 * alerts (`user_alerts (organization_id, user_id, …)`) instead of the whole
 * resource table.
 */
export const readerAlertsWhere = (reader: { organizationId: string; userId: string }):
Prisma.UserAlertListRelationFilter => ({
  some: { organizationId: reader.organizationId, userId: reader.userId },
})
