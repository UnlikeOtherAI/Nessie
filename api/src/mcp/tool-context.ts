import type { LivePersonDisplayResolver } from '@nessie/team-admin'
import type { AgentAccessScope, PrismaClient } from '@prisma/client'
import type { Pool } from 'pg'
import type { ZodTypeAny } from 'zod'
import type { SpreadsheetServiceDeps } from '@nessie/knowledge'
import type { KnowledgeAccess } from '../services/knowledge-reader.js'
import type {
  EncryptionKeyRingInput,
  FileService,
  PgRealtimeTransport,
} from '@nessie/runtime'
import type { AuthorizedActionContext, NewsletterSignupOrigins, TaskEventOrigin, TaskLabelSummary } from '@nessie/schemas'

import type { McpAgentsRuntime } from './agents-runtime.js'
import type { McpCalendarRuntime } from './calendar-runtime.js'
import type { McpClientsRuntime } from './clients-runtime.js'
import type { McpSitePagesRuntime } from './site-pages-runtime.js'

/**
 * What a tool is handed, and what a tool is.
 *
 * The context carries the resolved actor for the credential that authenticated
 * the call, the scopes that credential holds, and the *same* access predicates
 * and service functions the HTTP routes use. That last part is the rule: a tool
 * is an adapter over the function a person's click calls, never a second
 * implementation of it, so an agent cannot reach anything its granting human
 * could not — the standard `docs/standards/personal-assistant-tools.md` already
 * sets for the assistant's own tools.
 */
export type McpToolContext = {
  /**
   * The granting human, resolved fresh from the credential on every call, in
   * the one team of the connection this call runs in (`admitAgentTeam`, which
   * re-proves the person's place in that team per call).
   *
   * Its `tenant.projectId` is the team's project at pairing time and is
   * **attribution, not authority**, so a tool must never treat it as proof of
   * access to a project — derive that from the live predicates instead
   * (`isProjectAccessibleToActor`, `getTask`'s visibility narrowing,
   * `canReadSpace` / `canWriteSpace`, `checkPolicy`). Every tool here does; a
   * new one that reads `tenant.projectId` to decide what a caller may see
   * would be the first to get this wrong.
   */
  /**
   * Live selected-team people and entitled agents, never a persisted roster copy,
   * read as the actor the calling tool admitted with `humanAuthority`.
   */
  taskAssignees?: (actor: AuthorizedActionContext) => Promise<{
    people: { id: string; displayName: string | null }[]
    agents: { id: string; name: string }[]
  }>
  personDisplays?: LivePersonDisplayResolver
  adminOrigin?: string | null
  /** Pass null when the family app cannot open this particular resource. */
  teamUrl?: (path: string, familyPath?: string | null) => Promise<string | undefined>
  actorContext: AuthorizedActionContext
  approvalRuntime?: {
    effects?: import('../services/approval-effects.js').ApprovalEffectServices
    finance?: ReturnType<typeof import('./finance-approval-runtime.js').createFinanceApprovalRuntime>
    announce: (actor: AuthorizedActionContext,
      approval: ReturnType<typeof import('@nessie/team-admin').mapApprovalRequest>,
      resolution: 'approved' | 'rejected' | 'expired') => Promise<void>
    reconcile: (actor: AuthorizedActionContext, agentId: string,
      body: import('@nessie/schemas').ReconcileAgentCoreDocumentBody,
      paired: import('../services/agent-core-reconcile.js').PairedCoreDecision) =>
      ReturnType<typeof import('../services/agent-core-reconcile.js').reconcileAgentCoreForPerson>
  }
  /** Account preference resolved by credential verification for this request. */
  mcpAccessInheritanceEnabled?: boolean
  replaceTeamAvatar?: (image: import('../services/uoa-avatar.js').UoaAvatarUpload) =>
    ReturnType<typeof import('../services/mcp-agent/team-avatar.js').replaceAgentTeamAvatar>
  requestMetadata?: { ip: string; userAgent?: string }
  /**
   * The deployment at-rest key ring. Task mutations build their board-source
   * write-back collaborator from it so provider credentials stay separate from
   * signing material.
   */
  humanAuthority?: import('@nessie/runtime').HumanAuthorityAdmission
  uoaAssuranceResolver?: import('@nessie/runtime').UoaOrgRequestDeps['assuranceResolver']
  uoaIdentityDirectory?: import('../services/uoa-identity-directory.js').UoaIdentityDirectory
  buildChannelRealtimeScopes?: import('../routes/types.js').RouteDeps['buildChannelRealtimeScopes']
  /** The projects a ticket search covers: those of every list, and a security project it names. */
  searchableProjectIds?: import('../routes/types.js').RouteDeps['searchableProjectIds']
  taskVisibilityFor?: import('../routes/types.js').RouteDeps['taskVisibilityFor']
  memoryPool?: Pool | null
  messageMemoryCaptureConfig?: import('../routes/types.js').RouteDeps['messageMemoryCaptureConfig']
  sharedModelClient?: import('../routes/types.js').RouteDeps['sharedModelClient']
  auditRequest?: { ipAddress: string; userAgent?: string | undefined }
  /** DeepTest's services as the review pages' routes call them. Absent, the code review tools say so. */
  codeReviews?: import('../services/deeptest-access.js').DeepTestServiceDeps | null
  /** Same admitted gateway as the session routes. Absent until that owner is integrated. */
  codingSessions?: import('@nessie/executor-manage/coding-session-tools').CodingSessionToolGateway
  encryptionKeyRing: EncryptionKeyRingInput
  /**
   * The secret the ticket Search route seals its cursors with. Optional for
   * partial test contexts; absent, `nessie_task_search` is unavailable.
   */
  cursorSecret?: string
  /**
   * What the Clients tools are built with (`McpClientsRuntime`). Optional for
   * partial test contexts; absent, those tools say Clients is unavailable.
   */
  clients?: McpClientsRuntime | null
  publicFormOrigins?: NewsletterSignupOrigins
  /**
   * What the agent tools are built with (`McpAgentsRuntime`). Optional for
   * partial test contexts; absent, those tools say agents are unavailable.
   */
  agents?: McpAgentsRuntime | null
  telephoneVoice?: ReturnType<typeof import('../services/voice/telephony/agent-telephone-voice.js').createAgentTelephoneVoice>
  sitePages?: McpSitePagesRuntime | null
  /**
   * What the calendar tools are built with (`McpCalendarRuntime`). Optional for
   * partial test contexts; absent, those tools say the calendar is unavailable.
   */
  calendar?: McpCalendarRuntime | null
  /**
   * What the Finance tools are built with (`McpFinanceRuntime`). Optional for
   * partial test contexts; absent, those tools say Finance is unavailable.
   */
  finance?: import('./finance-runtime.js').McpFinanceRuntime | null
  mail?: import('./mail-runtime.js').McpMailRuntime | undefined
  /** The shared policy engine, exactly as the routes call it. */
  checkPolicy: (
    prisma: PrismaClient,
    actorContext: AuthorizedActionContext,
    resourceType: 'knowledge_page' | 'knowledge_space',
    action: 'view' | 'read' | 'search' | 'create' | 'edit' | 'approve',
  ) => Promise<{ allowed: boolean; reasonCode: string }>
  /**
   * The process's one file service — the chokepoint every stored byte goes
   * through, as the upload and attachment routes use it. Optional so a caller
   * that builds a partial context (tests of tools that touch no file) keeps
   * compiling; a file tool refuses plainly when it is absent.
   */
  fileService?: FileService | null
  getTask: (taskId: string) => Promise<TaskWithOrigin | null>
  isProjectAccessibleToActor: (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ) => Promise<boolean>
  /**
   * The knowledge-base access seam the routes build with
   * `createKnowledgeReader` — the same provider and the same viewer builder, so
   * a tool cannot read or write by a different rule than a click does. Null on
   * a deployment with no knowledge provider configured.
   */
  knowledge: KnowledgeAccess | null
  prisma: PrismaClient
  /** The API origin from the HTTP origin policy, for provider callbacks and website chat embeds. */
  beginUpload?: import('./mail-upload.js').BeginUpload
  publicOrigin?: string
  /**
   * The realtime hub the routes publish through, so a comment an agent adds
   * refreshes an open ticket dialog exactly as a person's does. Optional for
   * partial test contexts; absent means nothing is announced.
   */
  realtime?: Pick<PgRealtimeTransport, 'publishWs'> | null
  scopes: AgentAccessScope[]
  /**
   * What a cursor, a rate limit or a mailbox read is bound to when the person
   * reads through their own Home Screen widgets instead of a paired program.
   * Never an agent credential's id: `contextHolderId` picks the right one.
   */
  holderId?: string
  /**
   * The process's one spreadsheet service — the same instance the HTTP routes
   * hold.
   *
   * Shared rather than built per request because the model cache is its
   * closure state: a second instance would give this
   * endpoint its own cache of every workbook a paired agent touched, paid for
   * again on the next call. Null on a deployment with no spreadsheet service,
   * which makes the tools say so plainly.
   */
  spreadsheet: SpreadsheetServiceDeps | null
  /**
   * The process's team-database connections, the ones the `/api/v1/tables`
   * routes use, for the `nessie_table_*` tools. Optional for partial test
   * contexts; absent, those tools say Tables are not available.
   */
  teamData?: import('@nessie/team-data').TeamDataConnections | null
  /**
   * The origin every ticket change this call makes carries: the agent access
   * credential, as `token`. An MCP call is a member's credential acting
   * without that member at a screen, so it never starts or steers an agent's
   * ticket work (docs/standards/ticket-work.md). Optional for partial test
   * contexts; absent, the events are `system`, which starts nothing either.
   */
  taskEventOrigin?: TaskEventOrigin
}

/** The paired program's credential, or the person's own widgets (`holderId`). */
export const contextHolderId = (context: McpToolContext): string | undefined =>
  context.holderId ?? context.actorContext.actionContext.agentCredentialId

/** The parts of a task record these tools read. */
export type TaskWithOrigin = {
  /** Its key, `ERP-42`; null in no project. */
  key?: string | null
  runId?: string | null
  commentCount?: number
  externalLink: { externalUrl: string; provider: string; writeMode: string } | null
  id: string
  labels?: TaskLabelSummary[]
  projectId?: string | null
  status?: string
}

/**
 * What calling a tool does to the person's workspace, declared by the tool
 * rather than guessed by any client.
 *
 * It becomes the MCP `readOnlyHint` / `destructiveHint` annotations, which is
 * what clients decide confirmation on: ChatGPT treats a tool without
 * `readOnlyHint` as a write and asks before every call, so an undeclared read
 * turned "show me the board" into a prompt. `write` creates or changes and
 * keeps history; `delete` removes something a person may not get back.
 */
export type McpToolEffect = 'read' | 'write' | 'delete'

/** A tool's bounded image with the metadata that accompanies it. */
export class McpImageResult {
  constructor(
    readonly metadata: Record<string, unknown>,
    readonly image: { type: 'image'; data: string; mimeType: string },
  ) {}
}

export type McpToolDefinition = {
  /** A bounded canonical result whose error/receipt semantics survive the MCP adapter. */
  returnsMcpResult?: true
  /** This tool can reach a registered external website. */
  openWorld?: boolean
  description: string
  effect: McpToolEffect
  /** Classify the actual effect of validated arguments for a mixed-effect legacy tool. */
  effectForInput?: (input: Record<string, unknown>) => McpToolEffect
  /**
   * Scope enforced by the MCP runner before `run` executes, so no lookup runs
   * for an unentitled credential (Step 5 / P8c). Added area by area with each
   * verb sweep; tools without it still check scopes inside `run`.
   */
  requiredScope?: AgentAccessScope
  /**
   * What a person sees for this tool in a client's tool list and approval
   * prompt — a short sentence-case phrase, never the snake_case name. Claude's
   * connector directory requires one on every tool.
   */
  title: string
  /** Raw Zod shape, which is what the MCP SDK turns into a JSON schema. */
  inputSchema: Record<string, ZodTypeAny>
  /** Reject unknown fields before SDK parsing can strip them on either call path. */
  strictInput?: boolean
  /** Shape of a successful structured result, also returned by section discovery. */
  outputSchema?: Record<string, ZodTypeAny>
  name: string
  run: (context: McpToolContext, input: Record<string, unknown>) => Promise<unknown>
}
