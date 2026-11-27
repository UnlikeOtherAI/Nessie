import type { McpToolDefinition } from '../tool-context.js'
import { financeCashTools } from './finance-cash.js'
import { financeDocumentArtifactTool } from './finance-document-artifacts.js'
import { financeDocumentMailTools } from './finance-document-mail.js'
import { financeDocumentProposalTools } from './finance-document-proposals.js'
import { financeDocumentTools } from './finance-documents.js'
import { financeIssuerProposalTool } from './finance-issuer-proposals.js'
import { financeOverviewTools } from './finance-overview.js'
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
export const financeTools = (): McpToolDefinition[] => [
  ...financeOverviewTools(),
  ...financeCashTools(),
  ...financeProposalTools(),
  financeIssuerProposalTool(),
  ...financeNativeProposalTools(),
  ...financeReportTools(),
  ...financeRecordTools(),
  ...financeDocumentTools(),
  ...financeDocumentProposalTools(),
  financeDocumentArtifactTool(),
  ...financeDocumentMailTools(),
]
