import type { McpToolDefinition } from '../tool-context.js'
import { financeCashTools } from './finance-cash.js'
import { financeDocumentTools } from './finance-documents.js'
import { financeGeneralLedgerTools } from './finance-general-ledger.js'
import { financeOverviewTools } from './finance-overview.js'
import { financePayableEntryTool, financePayableProposalTool } from './finance-payable-proposals.js'
import { financeProposalTools } from './finance-proposals.js'
import { financeRecordTools } from './finance-records.js'
import { financeReportTools } from './finance-reports.js'

/**
 * Finance through the MCP server (docs/standards/paired-agents.md → "Finance";
 * inventory in docs/testing/finance-mcp.md). Every tool calls the service its
 * Finance screen calls, as the person who approved the credential, in the
 * selected team. Recording money, signing off, issuing and sending stay the
 * person's own steps.
 */
export const financeTools = (): McpToolDefinition[] => [
  ...financeOverviewTools(),
  ...financeCashTools(),
  ...financeProposalTools(),
  financePayableProposalTool(),
  financePayableEntryTool(),
  ...financeReportTools(),
  ...financeRecordTools(),
  ...financeDocumentTools(),
  ...financeGeneralLedgerTools(),
]
