import type { McpToolDefinition } from '../tool-context.js'
import { financeBooksTools } from './finance-books.js'
import { financeCashTools } from './finance-cash.js'
import { financeDocumentPdfPrepareTool } from './finance-document-artifacts.js'
import { financeDocumentProposalTools } from './finance-document-proposals.js'
import { financeDocumentTools } from './finance-documents.js'
import { financeDebtAdjustmentProposalTools } from './finance-debt-adjustment-proposals.js'
import { financeGeneralLedgerTools } from './finance-general-ledger.js'
import { financeOverviewTools } from './finance-overview.js'
import { financePayableTools } from './finance-payable-proposals.js'
import { financeNativeProposalTools } from './finance-native-proposals.js'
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
export const financeCashToolsGroup = (): McpToolDefinition[] => [
  ...financeOverviewTools(),
  ...financeCashTools(),
  ...financeProposalTools(),
]

export const financeBillingToolsGroup = (): McpToolDefinition[] => [
  ...financeRecordTools(),
  ...financeDocumentTools(),
  ...financeDocumentProposalTools(),
  financeDocumentPdfPrepareTool(),
  ...financeNativeProposalTools(),
  ...financeDebtAdjustmentProposalTools(),
]

export const financePayablesToolsGroup = (): McpToolDefinition[] => [
  ...financePayableTools(),
]

export const financeLedgerToolsGroup = (): McpToolDefinition[] => [
  ...financeGeneralLedgerTools(),
  ...financeBooksTools(),
]

export const financeReportsToolsGroup = (): McpToolDefinition[] => [
  ...financeReportTools(),
]

export const financeTools = (): McpToolDefinition[] => [
  ...financeCashToolsGroup(),
  ...financeBillingToolsGroup(),
  ...financePayablesToolsGroup(),
  ...financeLedgerToolsGroup(),
  ...financeReportsToolsGroup(),
]
