import { Prisma, type NewsletterTemplate as TemplateRow, type PrismaClient } from '@prisma/client'
import {
  NEWSLETTER_LIMITS,
  type NewsletterEmailDocument,
  type NewsletterTemplate,
  type NewsletterTemplateCreate,
} from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import { NewsletterError, type NewsletterScope } from './newsletter-errors.js'
import { prepareNewsletterContent } from './newsletter-sanitize.js'

/**
 * The designs a team saved to start campaigns from. Nessie's own presets live
 * in the admin and arrive as content; these are the team's, and another team's
 * answers as a missing one.
 */

const view = (row: TemplateRow): NewsletterTemplate => ({
  content: row.content as unknown as NewsletterEmailDocument,
  createdAt: row.createdAt.toISOString(),
  id: row.id,
  name: row.name,
})

export const listNewsletterTemplates = async (
  db: NewsletterDb,
  scope: NewsletterScope,
): Promise<NewsletterTemplate[]> =>
  (await db.newsletterTemplate.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: NEWSLETTER_LIMITS.templatesPerTeam,
  })).map(view)

export const saveNewsletterTemplate = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  input: NewsletterTemplateCreate,
): Promise<NewsletterTemplate> => {
  const content = prepareNewsletterContent(input.content)
  return prisma.$transaction(async (tx) => {
    // One save at a time for a team, so two at the cap cannot both pass the count.
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtext(${`newsletter-templates:${scope.teamId}`}))`)
    const kept = await tx.newsletterTemplate.count({
      where: { organizationId: scope.organizationId, teamId: scope.teamId },
    })
    if (kept >= NEWSLETTER_LIMITS.templatesPerTeam) {
      throw new NewsletterError('NEWSLETTER_TEMPLATE_LIMIT', 'This team has as many templates as it can keep')
    }
    // A name is the team's way to tell its templates apart, so it is taken whatever its case or spacing.
    const name = input.name.trim()
    const taken = await tx.newsletterTemplate.findFirst({
      where: {
        organizationId: scope.organizationId, teamId: scope.teamId, name: { equals: name, mode: 'insensitive' },
      },
      select: { id: true },
    })
    if (taken) {
      throw new NewsletterError('VALIDATION_ERROR', `The team already has a template called ${JSON.stringify(name)}`,
        { reason: 'NEWSLETTER_TEMPLATE_NAME_TAKEN', templateId: taken.id })
    }
    return view(await tx.newsletterTemplate.create({
      data: {
        content: content as unknown as Prisma.InputJsonValue,
        createdByUserId: scope.userId,
        name,
        organizationId: scope.organizationId,
        teamId: scope.teamId,
      },
    }))
  })
}

export const deleteNewsletterTemplate = async (
  prisma: PrismaClient,
  scope: NewsletterScope,
  id: string,
): Promise<void> => {
  const deleted = await prisma.newsletterTemplate.deleteMany({
    where: { id, organizationId: scope.organizationId, teamId: scope.teamId },
  })
  if (deleted.count === 0) throw new NewsletterError('NEWSLETTER_TEMPLATE_NOT_FOUND', 'Template not found')
}
