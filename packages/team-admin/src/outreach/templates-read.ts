import type { MessageTemplate as MessageTemplateRow, MessageTemplateVariant as VariantRow } from '@prisma/client'
import {
  OutreachMergeFieldSchema,
  type MessageTemplate,
  type MessageTemplateListQuery,
  type MessageTemplateVariant,
  type OutreachApprovalState,
  type OutreachChannel,
  type OutreachProviderCategory,
  type OutreachPurpose,
} from '@nessie/schemas'
import { z } from 'zod'

import type { OutreachDb, OutreachTeamScope } from './errors.js'

/**
 * A team's templates as every member reads them (docs/standards/outreach.md →
 * "Templates"): one shape for the Templates page, its route and the agents'
 * `clients_template_list`. Each channel × language shows its newest revision,
 * and an older approved WhatsApp revision while it is still the one sending.
 */

const iso = (value: Date | null): string | null => value?.toISOString() ?? null

const variantView = (row: VariantRow): MessageTemplateVariant => ({
  approvalState: row.approvalState as OutreachApprovalState,
  body: row.body,
  channel: row.channel as OutreachChannel,
  decidedAt: iso(row.decidedAt),
  id: row.id,
  language: row.language,
  parameterOrder: row.parameterOrder,
  providerCategory: row.providerCategory as OutreachProviderCategory | null,
  providerTemplateId: row.providerTemplateId,
  rejectionReason: row.rejectionReason,
  revision: row.revision,
  subject: row.subject,
  submittedAt: iso(row.submittedAt),
  updatedAt: row.updatedAt.toISOString(),
})

/** The newest revision of each channel × language, and the newest approved one when that is older. */
export const currentMessageTemplateVariants = (rows: readonly VariantRow[]): VariantRow[] => {
  const ordered = [...rows].sort((left, right) => right.revision - left.revision)
  const kept: VariantRow[] = []
  const newest = new Set<string>()
  const approved = new Set<string>()
  for (const row of ordered) {
    const slot = `${row.channel}:${row.language}`
    const first = !newest.has(slot)
    const firstApproved = row.approvalState === 'approved' && !approved.has(slot)
    if (first || firstApproved) kept.push(row)
    newest.add(slot)
    if (row.approvalState === 'approved') approved.add(slot)
  }
  return kept.sort((left, right) => left.channel.localeCompare(right.channel)
    || left.language.localeCompare(right.language) || right.revision - left.revision)
}

export const messageTemplateView = (row: MessageTemplateRow & { variants: VariantRow[] }): MessageTemplate => ({
  archivedAt: iso(row.archivedAt),
  createdAt: row.createdAt.toISOString(),
  defaultLanguage: row.defaultLanguage,
  id: row.id,
  mergeFields: z.array(OutreachMergeFieldSchema).safeParse(row.mergeFields).data ?? [],
  name: row.name,
  purpose: row.purpose as OutreachPurpose,
  updatedAt: row.updatedAt.toISOString(),
  variants: currentMessageTemplateVariants(row.variants).map(variantView),
})

/** The team's templates by name; with a channel, only those with wording for it, and only that wording. */
export const listMessageTemplates = async (
  db: OutreachDb, scope: OutreachTeamScope, query: MessageTemplateListQuery,
): Promise<MessageTemplate[]> => {
  const rows = await db.messageTemplate.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId,
      ...(query.includeArchived ? {} : { archivedAt: null }),
      ...(query.channel ? { variants: { some: { channel: query.channel } } } : {}) },
    include: { variants: query.channel ? { where: { channel: query.channel } } : true },
    orderBy: [{ nameKey: 'asc' }, { id: 'asc' }],
  })
  return rows.map(messageTemplateView)
}
