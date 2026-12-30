import type { PrismaClient } from '@prisma/client'
import { undeliverableRecipientDomains, type RecipientDomainDns } from '@nessie/agent-mail'
import type { MailUndeliverableDomain } from '@nessie/schemas'

import { ConnectedMailError } from './connected-mail-core.js'

/** An address nobody can receive mail at, refused before the email is accepted. */
export class UndeliverableRecipientError extends ConnectedMailError {
  constructor(readonly domains: readonly MailUndeliverableDomain[]) {
    super('RECIPIENT_DOMAIN_UNREACHABLE')
  }
}

export type RecipientDomainDeps = {
  /** Public DNS, set where the server starts. Without it no address is refused by its domain. */
  recipientDomainDns?: RecipientDomainDns
}

type Recipients = { to: readonly string[]; cc?: readonly string[]; bcc?: readonly string[] }

/** Every person's send asks this while its sender can still correct the address. */
export const requireDeliverableRecipients = async (
  deps: RecipientDomainDeps,
  mail: Recipients,
  ownAddress: string,
): Promise<void> => {
  if (!deps.recipientDomainDns) return
  const domains = await undeliverableRecipientDomains(
    [...mail.to, ...mail.cc ?? [], ...mail.bcc ?? []], { ownAddress, dns: deps.recipientDomainDns },
  )
  if (domains.length > 0) throw new UndeliverableRecipientError(domains)
}

/** The same question for a draft, asked of the recipients the provider holds. */
export const requireDeliverableDraft = async (
  prisma: PrismaClient, deps: RecipientDomainDeps, connectionId: string, draft: Recipients,
): Promise<void> => {
  if (!deps.recipientDomainDns) return
  const account = await prisma.commsConnection.findUnique({
    where: { id: connectionId }, select: { externalUserId: true },
  })
  await requireDeliverableRecipients(deps, draft, account?.externalUserId ?? '')
}
