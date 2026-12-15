import { COMMS_CONTACT_LIST_LIMITS } from '@nessie/schemas'

import type { NewsletterDb } from './newsletter-campaign-view.js'
import type { NewsletterScope, NewsletterTeamScope } from './newsletter-errors.js'

/**
 * The list a new public form fills when the team names none
 * (docs/standards/newsletter-signup-forms.md → "Where a form is live"): made
 * in the form's own transaction and named after it, so the form is that
 * list's one source. A signup form's list sends as any list does; a contact
 * form's requires consent (docs/standards/contact-forms.md).
 */

/**
 * The name of a form's own new list: the form's, or with " (2)", " (3)"… when
 * the team has a list of that name already, letter case aside, as list names
 * are unique.
 */
const ownListName = async (db: NewsletterDb, scope: NewsletterTeamScope, name: string): Promise<string> => {
  const taken = new Set((await db.commsContactList.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, name: { startsWith: name.slice(0, 40), mode: 'insensitive' } },
    select: { name: true },
  })).map((row) => row.name.toLowerCase()))
  for (let turn = 1; ; turn += 1) {
    const suffix = turn === 1 ? '' : ` (${turn})`
    const candidate = `${name.slice(0, COMMS_CONTACT_LIST_LIMITS.nameCharacters - suffix.length)}${suffix}`
    if (!taken.has(candidate.toLowerCase())) return candidate
  }
}

/** Makes the form's own list and answers its id; the caller holds the transaction and has counted the team's lists. */
export const createPublicFormOwnList = async (
  db: NewsletterDb,
  scope: NewsletterScope,
  formName: string,
  options: { consentRequired: boolean },
): Promise<string> => (await db.commsContactList.create({
  data: {
    consentRequired: options.consentRequired,
    createdByUserId: scope.userId,
    name: await ownListName(db, scope, formName),
    organizationId: scope.organizationId,
    teamId: scope.teamId,
  },
  select: { id: true },
})).id
