import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { OutreachQuotePort, OutreachTranslatePort } from '@nessie/team-admin'

import type { ContactServiceDeps } from '../contacts/deps.js'

/**
 * What the outreach services need from the API (docs/standards/outreach.md):
 * the CRM read as a person, the team's translation and the SMS price, each as
 * the person a request or an approval press carries. Built once per
 * registration, so the CRM reader's cache lives in a closure and never at
 * module scope.
 */

export type OutreachAudienceLimits = {
  /** How long one request keeps reading before it answers; the caller asks again. */
  budgetMs: number
  /** CRM records read a step. */
  read: number
}

/** Under the eight seconds a person waits for one answer, as the newsletter's audience is. */
export const OUTREACH_AUDIENCE_LIMITS: OutreachAudienceLimits = { budgetMs: 5_000, read: 16 }

export type OutreachServices = {
  prisma: PrismaClient
  contacts: ContactServiceDeps
  /** Over `OUTREACH_AUDIENCE_LIMITS`, read afresh by every call; tests bound a call's reading here. */
  audienceLimits: Partial<OutreachAudienceLimits>
  /** The team's translation as this person; undefined when the team has none set up. */
  translatorFor: (actor: AuthorizedActionContext, teamId: string) => Promise<OutreachTranslatePort | undefined>
  /** The SMS price as this person; undefined when this server sends no texts. */
  quoteFor: (actor: AuthorizedActionContext) => OutreachQuotePort | undefined
}
