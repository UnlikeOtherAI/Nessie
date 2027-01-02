import type { PrismaClient } from '@prisma/client'

/**
 * Which of the team's forms each CRM record came through, by the form's name:
 * the label that tells people apart when several contact and signup forms fill
 * one list (docs/standards/comms-contact-lists.md). Read from the submissions
 * and signups Nessie keeps, oldest first, each form once. A signup counts when
 * it was added, which is when it joins a list.
 */
export const formsCameThrough = async (
  prisma: PrismaClient,
  authority: { id: string; teamId: string },
  recordIds: readonly string[],
): Promise<Map<string, string[]>> => {
  const names = new Map<string, string[]>()
  if (recordIds.length === 0) return names
  const where = { authorityId: authority.id, providerRecordId: { in: [...recordIds] }, teamId: authority.teamId }
  const select = { createdAt: true, form: { select: { name: true } }, providerRecordId: true } as const
  const [submissions, signups] = await Promise.all([
    prisma.contactFormSubmission.findMany({
      distinct: ['formId', 'providerRecordId'], orderBy: { createdAt: 'asc' }, select, where,
    }),
    prisma.newsletterSignup.findMany({
      distinct: ['formId', 'providerRecordId'], orderBy: { createdAt: 'asc' }, select, where: { ...where, state: 'added' },
    }),
  ])
  const rows = [...submissions, ...signups].sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
  for (const { form, providerRecordId } of rows) {
    if (providerRecordId === null) continue
    const known = names.get(providerRecordId) ?? []
    if (!known.includes(form.name)) names.set(providerRecordId, [...known, form.name])
  }
  return names
}
