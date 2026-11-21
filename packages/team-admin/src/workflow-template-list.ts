import type { AuthorizedActionContext } from '@nessie/schemas'
import { workflowInstallationEntitlementFilter } from './workflow-access.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildPage,
  decodeKeysetCursor,
  resolvePageLimit,
  type PaginationDirection,
} from '@nessie/schemas'

export type WorkflowTemplateListInput = {
  cursor?: string
  direction?: PaginationDirection
  limit?: number
}

/**
 * The list behind Admin's workflow picker and the PA's workflow_list tool.
 * Templates belong to the organisation catalogue. Their installation counts
 * cover the same entitled rows as the selected team's installation list.
 */
export const listWorkflowTemplatesForOrganization = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  input: WorkflowTemplateListInput = {},
) => {
  const organizationId = actor.tenant.organizationId
  const limit = resolvePageLimit(input.limit)
  const where: Prisma.WorkflowTemplateWhereInput = { organizationId }
  const total = await prisma.workflowTemplate.count({ where })
  const cursor = decodeKeysetCursor(input.cursor)
  const backwards = input.direction === 'backward'
  if (cursor) {
    where.OR = [
      { createdAt: { [backwards ? 'gt' : 'lt']: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { [backwards ? 'gt' : 'lt']: cursor.id } },
    ]
  }

  const templates = await prisma.workflowTemplate.findMany({
    where,
    orderBy: backwards
      ? [{ createdAt: 'asc' }, { id: 'asc' }]
      : [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    select: {
      bindingSchema: true,
      createdAt: true,
      createdByActorId: true,
      createdByActorType: true,
      description: true,
      graphJson: true,
      id: true,
      name: true,
      organizationId: true,
      requiredEnvironmentTemplateIds: true,
      triggersJson: true,
      updatedAt: true,
      variableSchema: true,
      version: true,
    },
  })
  const page = buildPage({ direction: input.direction, hasCursor: Boolean(cursor), limit, rows: templates, total })
  const templateIds = page.data.map((template) => template.id)
  const installationCounts = templateIds.length === 0
    ? []
    : await prisma.workflowInstallation.groupBy({
      by: ['workflowTemplateId', 'status'],
      where: { organizationId, workflowTemplateId: { in: templateIds },
        ...await workflowInstallationEntitlementFilter(prisma, actor) },
      _count: { _all: true },
    })
  const summaries = new Map<string, { active: number; total: number }>()
  for (const row of installationCounts) {
    const summary = summaries.get(row.workflowTemplateId) ?? { active: 0, total: 0 }
    summary.total += row._count._all
    if (row.status === 'active') summary.active += row._count._all
    summaries.set(row.workflowTemplateId, summary)
  }

  return {
    data: page.data.map((template) => ({
      installationSummary: summaries.get(template.id) ?? { active: 0, total: 0 },
      template,
    })),
    meta: page.meta,
  }
}
