import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

// Finance routing. The Finance pages hold a team's books and no run is offered
// a tool that reads them (`finance_native_read` stays out of the catalogue:
// docs/testing/finance-native-agent-tools.md). A model that is not told this
// searches documents and conversations for minutes and then reports the records
// as absent. It is told what it cannot see and how the person can hand it the
// figures: the accountant export they download themselves. The only built-in tool
// that touches Finance is `mail_send_to_finance`, which adds a receipt from mail.

export type FinanceRoutingFacts = {
  /** `attachment_read` survived this run's tool policy, so an attached export can be read. */
  canReadAttachments: boolean
  /** `mail_send_to_finance` survived it too, so an email attachment can become a receipt. */
  canSendReceipts: boolean
}

/**
 * Facts for a person in a selected team, asking in their own run. The
 * separate Finance page still checks record access. Tool names do not establish native
 * access or coverage. A website assistant keeps its own instructions.
 */
export const loadFinanceRoutingFacts = async (
  prisma: Pick<PrismaClient, 'agent'>,
  input: { actorContext: AuthorizedActionContext; agentId: string; toolIds: ReadonlySet<string> },
): Promise<FinanceRoutingFacts | null> => {
  const { actor } = input.actorContext
  if (actor.actorType !== 'user' || !input.actorContext.tenant.teamId) return null
  const siteAgent = await prisma.agent.findUnique({
    where: { id: input.agentId }, select: { siteAgentInstallation: { select: { id: true } } },
  })
  if (siteAgent?.siteAgentInstallation) return null
  return {
    canReadAttachments: input.toolIds.has('attachment_read'),
    canSendReceipts: input.toolIds.has('mail_send_to_finance'),
  }
}

export const buildFinanceRoutingBlock = (facts: FinanceRoutingFacts | null | undefined): string | null => {
  if (!facts) return null
  return [
    'Finance:',
    '- The [Finance](/finance) pages keep this team’s cash accounts, receipts, supplier bills, invoices, payments '
      + 'and reports. '
      + (facts.canSendReceipts
        ? 'This conversation cannot read those records. mail_send_to_finance puts one email attachment into the '
          + 'receipts and changes nothing else there. '
        : 'This conversation has no built-in reader or writer for those records. ')
      + 'Searching documents, files, messages or memory does not reach them.',
    '- When asked about them, say so in your first reply without searching. Never say they are empty, missing, paid '
      + 'or not overdue on the strength of a search.',
    facts.canReadAttachments
      ? '- If they have access, ask the person to open [Reports](/finance/live/cash/reports), set From and Through, '
        + 'choose Freeze export under Accountant export, download the CSV and attach it in a private conversation '
        + 'they choose. Read it with '
        + 'attachment_read: receivable rows are issued invoices; supplier_bill rows are bills to pay, with the '
        + 'supplier in account and the bill reference in description. Both carry due_date and outstanding. Answer '
        + 'in everyday words, and say when the export was saved and which sections it left out.'
      : '- Ask the person for the figures, or name the Finance page that shows them.',
  ].join('\n')
}
