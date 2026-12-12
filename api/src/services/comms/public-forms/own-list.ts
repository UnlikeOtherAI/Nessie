import type { PrismaClient } from '@prisma/client'
import { COMMS_CONTACT_LIST_LIMITS, type AuthorizedActionContext } from '@nessie/schemas'
import type { NewsletterScope } from '@nessie/team-admin'

import { emitAuditEvent } from '../../audit.js'
import { ContactActionError } from '../contacts/errors.js'

/**
 * A public form's own list, as a person of the team creates the form
 * (docs/standards/newsletter-signup-forms.md → "Where a form is live"): a
 * list like any other, which counts against the team's lists and is audited
 * when it is made.
 */

/** Refuses a new form its own list when the team already keeps as many lists as it can. */
export const requirePublicFormListRoom = async (prisma: PrismaClient, scope: NewsletterScope): Promise<void> => {
  if (await prisma.commsContactList.count({
    where: { organizationId: scope.organizationId, teamId: scope.teamId },
  }) >= COMMS_CONTACT_LIST_LIMITS.listsPerTeam) {
    throw new ContactActionError(409, 'CONTACT_LIST_LIMIT', 'This team has as many lists as it can keep')
  }
}

/** The audit entry a form's own new list leaves, naming the form it was made for. */
export const auditPublicFormOwnList = (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope, formId: string, listId: string,
): Promise<void> => emitAuditEvent(prisma, {
  action: 'comms.contact_list.created', actorContext: actor, metadata: { formId, teamId: scope.teamId },
  outcome: 'success', resourceId: listId, resourceType: 'comms_contact_list',
})
