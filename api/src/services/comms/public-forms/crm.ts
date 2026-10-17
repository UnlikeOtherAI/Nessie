import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, CommsCustomerImportProperty } from '@nessie/schemas'
import type { NewsletterScope } from '@nessie/team-admin'

import type { ContactServiceDeps } from '../contacts/deps.js'
import { contactCrmProvider, contactViewer } from '../contacts/record-reader.js'
import { listVisibleCustomerAuthorities } from '../customer-authority-access.js'
import { CustomerImportError } from '../customer-import/errors.js'
import { importAuthorityNameKeys } from '../customer-import/provider.js'
import { requireCustomerImportAuthority } from '../customer-import/store.js'

/**
 * What a public form reads of the team's CRM as the person working on it
 * (docs/standards/newsletter-signup-forms.md → "A form",
 * docs/standards/contact-forms.md): the properties a field may name, and the
 * properties a person's name is kept in.
 */

/**
 * The CRM's properties as this person reads them, through the import's own
 * gate (`requireCustomerImportAuthority`) and the import's own provider: what
 * a form's fields are held to, and where its email field is written.
 */
export const publicFormCrmProperties = async (
  contacts: ContactServiceDeps, actor: AuthorizedActionContext, scope: NewsletterScope,
): Promise<CommsCustomerImportProperty[]> => {
  const authority = await requireCustomerImportAuthority(contacts.prisma, actor, scope.teamId)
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
  return authority ? importAuthorityNameKeys(authority) : []
}
