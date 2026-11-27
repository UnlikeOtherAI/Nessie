import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'

// Finance routing. The Finance pages hold a team's books and no run is offered
// a tool that reads them (`finance_native_read` stays out of the catalogue:
// docs/testing/finance-native-agent-tools.md). A model that is not told this
// searches documents and conversations for minutes and then reports the records
// as absent. It is told what it cannot see and how the person can hand it the
// figures: the accountant export they download themselves.

export type FinanceRoutingFacts = {
  /** `attachment_read` survived this run's tool policy, so an attached export can be read. */
  canReadAttachments: boolean
}

/**
 * Facts for a person who can open Finance (the platform rollout flag its pages
 * and API check), asking in their own run. A run that holds any `finance_` tool
 * has a real reader and needs none of this. A website assistant keeps its own
 * instructions.
 */
export const loadFinanceRoutingFacts = async (
  prisma: Pick<PrismaClient, 'agent' | 'user'>,
  input: { actorContext: AuthorizedActionContext; agentId: string; toolIds: ReadonlySet<string> },
): Promise<FinanceRoutingFacts | null> => {
  const { actor } = input.actorContext
  if (actor.actorType !== 'user' || [...input.toolIds].some((id) => id.startsWith('finance_'))) return null
  const person = await prisma.user.findUnique({ where: { id: actor.actorId }, select: { superAdmin: true } })
  if (!person?.superAdmin) return null
  const siteAgent = await prisma.agent.findUnique({
    where: { id: input.agentId }, select: { siteAgentInstallation: { select: { id: true } } },
  })
  if (siteAgent?.siteAgentInstallation) return null
  return { canReadAttachments: input.toolIds.has('attachment_read') }
}

export const buildFinanceRoutingBlock = (facts: FinanceRoutingFacts | null | undefined): string | null => {
  if (!facts) return null
  return [
    'Finance:',
    '- The [Finance](/finance) pages keep this team’s cash accounts, receipts, supplier bills, invoices, payments '
      + 'and reports. You cannot open or change those records from here, and searching documents, files, messages '
      + 'or memory does not reach them.',
    '- When asked about them, say so in your first reply without searching. Never say they are empty, missing, paid '
      + 'or not overdue on the strength of a search.',
    facts.canReadAttachments
      ? '- To advise on them, ask the person to open [Reports](/finance/live/cash/reports), set From and Through, '
        + 'choose Freeze export under Accountant export, download the CSV and attach it here. Read it with '
        + 'attachment_read: receivable rows are issued invoices; supplier_bill rows are bills to pay, with the '
        + 'supplier in account and the bill reference in description. Both carry due_date and outstanding. Answer '
        + 'in everyday words, and say when the export was saved and which sections it left out.'
      : '- Ask the person for the figures, or name the Finance page that shows them.',
  ].join('\n')
}
