import { useMemo, type RefObject } from 'react'
import type { SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { FINANCE_HELP_GUIDE_SCHEMA, FINANCE_HELP_TOPICS, FINANCE_PAGE_GUIDE_NAME, financeHelpGuide,
  type FinanceHelpText } from '../../../../facades/finance-help/model'
import type { FinanceHelpPageId } from '../../../../facades/finance-help/pages'
import { useSiteAgentCapabilities } from '../../../../hooks/useSiteAgentCapabilities'

export const FINANCE_PAGE_GUIDE_DESCRIPTION = 'Read Nessie’s written help for this Finance page: its buttons, tabs '
  + 'and forms, including reconciliation, receipt categories, cash exports, accounting statements, ledger '
  + 'source review, approvals, invoices and payments. Call it before answering any how-to or where-is question about Finance. '
  + 'Send no arguments for the page on screen. It returns written instructions only. '
  + 'Answer from a relevant result without reading it again.'

/**
 * Live Finance hides its pages from the assistant. This is what it may read
 * instead: the same written help the person sees in the rail.
 */
export const financePageGuide = (page: FinanceHelpPageId, t: FinanceHelpText): SiteAgentCapabilityDefinition => ({
  name: FINANCE_PAGE_GUIDE_NAME,
  description: FINANCE_PAGE_GUIDE_DESCRIPTION,
  inputSchema: FINANCE_HELP_GUIDE_SCHEMA,
  annotations: { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true },
  // Written help only, so a redraw of the live page must not cancel the call.
  pageIndependent: true,
  execute: (input) => {
    const requested = input.page === undefined ? page : FINANCE_HELP_TOPICS.find(id => id === input.page)
    return requested ? financeHelpGuide(page, requested, t) : { status: 'failed', error: 'finance_page_unknown' }
  },
})

export const useFinancePageGuide = (
  root: RefObject<HTMLElement | null>, page: FinanceHelpPageId, t: FinanceHelpText,
) => {
  const definitions = useMemo(() => [financePageGuide(page, t)], [page, t])
  useSiteAgentCapabilities(root, definitions, page)
}
