import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CommsCustomerImportProperty } from '@nessie/schemas'
import { publicFormAuthorityNameKeys, type NewsletterScope } from '@nessie/team-admin'

import type { ContactServiceDeps } from '../contacts/deps.js'
import { contactCrmProvider, contactViewer } from '../contacts/record-reader.js'
import { listVisibleCustomerAuthorities, loadVisibleCustomerAuthority } from '../customer-authority-access.js'
import { CustomerImportError } from '../customer-import/errors.js'

/**
 * What a public form reads of the team's CRM as the person working on it
 * (docs/standards/newsletter-signup-forms.md → "A form",
 * docs/standards/contact-forms.md): the properties a field may name, and the
 * properties a person's name is kept in.
 */

/**
 * Read the team's CRM properties as the person managing the form. The form
 * editor reads the same property catalogue as imports. A form edit only
 * stores field mappings, so it uses the form editor's membership gate.
 */
export const publicFormCrmProperties = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope,
): Promise<CommsCustomerImportProperty[]> => {
  const authority = await loadVisibleCustomerAuthority(contacts.prisma, actor, scope.teamId)
  if (!authority) throw new CustomerImportError(404, 'CRM_SCOPE_NOT_FOUND', 'CRM scope not found.')
  const provider = await contactCrmProvider(contacts, authority, contactViewer(actor))
  if (!provider.import) {
    throw new CustomerImportError(503, 'IMPORT_PROVIDER_UNAVAILABLE', 'This CRM cannot be written from Nessie.')
  }
  return (await provider.import.properties()).properties
}

/** Which CRM properties hold a person's name, from the team's CRM choice, so a page needs no CRM read. */
export const publicFormNameKeys = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, scope: NewsletterScope,
): Promise<string[]> => {
  const authority = (await listVisibleCustomerAuthorities(prisma, actor)).find((row) => row.teamId === scope.teamId)
  return authority ? publicFormAuthorityNameKeys(authority) : []
}
