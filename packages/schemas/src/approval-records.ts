import { z } from 'zod'
import { EmailInlineImagesSchema } from './email-media.js'

import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import {
  DeepCrmApprovalContextSchema,
  DeepCrmApprovalResumeStateSchema,
} from './deepcrm.js'
import { TimestampSchema } from '@nessie/executor-protocol/schema-primitives'

/**
 * What an approval is asking for, as a closed vocabulary.
 *
 * `action` used to be free text: effectful actions existed only as
 * bare string literals scattered across the worker and the API, and the
 * effect dispatcher (`api/src/services/approval-effects.ts`) switched on the
 * same strings, ending in a silent `default: return {}`. Nothing linked a
 * literal to the switch, so a typo produced the worst failure an approval
 * gate has: request filed, human approves, nothing happens — successfully,
 * with no error, and no way to tell a deliberately effect-free approval from
 * a misspelled one. Construction sites now draw from this object, and the
 * dispatch distinguishes the two sets below.
 */
export const APPROVAL_ACTIONS = {
  /** An agent-proposed to-do template wants activating. */
  agentTodoTemplatePublish: 'agent.todo_template.publish',
  /** An agent-authored knowledge draft wants publishing. */
  knowledgePagePublish: 'knowledge.page.publish',
  knowledgePagePublishV2: 'knowledge.page.publish.v2',
  /** A run is suspended on a tool call a human must approve before it runs. */
  toolInvoke: 'tool.invoke',
  /** The named person reviews a protected request in the original coding session. */
  ticketCodingDecision: 'ticket.coding_decision',
  platformSkillPublish: 'platform.skill.publish',
  /**
   * A run is parked on DeepCRM's `input_required` answer: a person confirms
   * or approves, and the continuation is re-issued once as that person.
   */
  deepCrmToolContinue: 'deepcrm.tool.continue',
  /**
   * A customer's request for an `ask` channel service waits for a manager:
   * Approve starts its service run as the approver's act.
   */
  clientsServiceRun: 'clients.service.run',
  /** An outreach batch waits for a person's Send; the press admits it as them (docs/standards/outreach.md). */
  clientsBatchSend: 'clients.batch.send',
  /**
   * A customer run's `stage` or `follow_up` entry: Approve applies it as the
   * presser (docs/standards/clients-records.md).
   */
  clientsRecordApply: 'clients.record.apply',
  /** A connected program asks the named person to post an exact receipt. */
  financeCashPostReceipt: 'finance.cash.post_receipt',
  financeCashOpenAccount: 'finance.cash.open_account',
  financeCashPostEntry: 'finance.cash.post_entry',
  financeCashTransfer: 'finance.cash.transfer',
  financeCashReverseEntry: 'finance.cash.reverse_entry',
  financeCashVoidReceipt: 'finance.cash.void_receipt',
  financeGeneralLedgerSetup: 'finance.general_ledger.setup',
  financeGeneralLedgerAccount: 'finance.general_ledger.account',
  financeGeneralLedgerPost: 'finance.general_ledger.post',
  financeGeneralLedgerReverse: 'finance.general_ledger.reverse',
  financeGeneralLedgerClose: 'finance.general_ledger.close',
  financeBooksDeclare: 'finance.books.declare',
  financeBooksRetire: 'finance.books.retire',
  financePayableBill: 'finance.payable.bill',
  financePayableCredit: 'finance.payable.credit',
  financePayablePayment: 'finance.payable.payment',
  financePayableReversal: 'finance.payable.reversal',
  financePayableReverseCredit: 'finance.payable.reverse_credit',
  financePayableVoidBill: 'finance.payable.void_bill',
  /** A connected program asks the named person to record an exact due scheduled entry. */
  financeCashPostScheduled: 'finance.cash.post_scheduled',
  /** A connected program asks the named person to import or sign off an exact bank statement. */
  financeCashStatement: 'finance.cash.statement',
  financeCashMatchGroup: 'finance.cash.match_group',
  financeNativeRecordSettlement: 'finance.native.settlement.record',
  financeNativeConfigureIssuer: 'finance.native.issuer.configure',
  financeNativeCreateSeries: 'finance.native.series.create',
  financeNativeAllocate: 'finance.native.allocation.create',
  financeNativeReverseAllocation: 'finance.native.allocation.reverse',
  financeNativeRecordRefund: 'finance.native.refund.record',
  financeNativeRecordDispute: 'finance.native.dispute.record',
  financeNativeResolveDispute: 'finance.native.dispute.resolve',
  financeNativeRemapInvoice: 'finance.native.association.remap',
  financeNativeRemapCredit: 'finance.native.association.remap_credit',
  financeNativePrepareInvoice: 'finance.native.invoice.prepare',
  financeNativePrepareCredit: 'finance.native.credit.prepare',
  financeNativeIssueInvoice: 'finance.native.invoice.issue',
  financeNativeIssueCredit: 'finance.native.credit.issue',
  financeNativeSendInvoice: 'finance.native.invoice.email.send',
  financeNativeSendCredit: 'finance.native.credit.email.send',
  financeNativeInvoiceAvailability: 'finance.native.invoice.availability.record',
  financeNativeCreditAvailability: 'finance.native.credit.availability.record',
  financeNativeInvoiceResponsibility: 'finance.native.invoice.responsibility.record',
  financeNativeCreditResponsibility: 'finance.native.credit.responsibility.record',
  financeNativeInvoiceRetention: 'finance.native.invoice.retention.extend',
  financeNativeCreditRetention: 'finance.native.credit.retention.extend',
} as const
export type ApprovalAction = (typeof APPROVAL_ACTIONS)[keyof typeof APPROVAL_ACTIONS]

/** Finance proposals complete inside their owning economic transaction. */
export const FINANCE_PROPOSAL_APPROVAL_ACTIONS = [
  APPROVAL_ACTIONS.financeCashPostReceipt, APPROVAL_ACTIONS.financeCashPostScheduled,
  APPROVAL_ACTIONS.financeCashStatement, APPROVAL_ACTIONS.financeCashMatchGroup,
  APPROVAL_ACTIONS.financeCashOpenAccount, APPROVAL_ACTIONS.financeCashPostEntry, APPROVAL_ACTIONS.financeCashTransfer,
  APPROVAL_ACTIONS.financeCashReverseEntry, APPROVAL_ACTIONS.financeCashVoidReceipt,
  APPROVAL_ACTIONS.financeGeneralLedgerSetup,
  APPROVAL_ACTIONS.financeGeneralLedgerAccount, APPROVAL_ACTIONS.financeGeneralLedgerPost,
  APPROVAL_ACTIONS.financeGeneralLedgerReverse, APPROVAL_ACTIONS.financeGeneralLedgerClose,
  APPROVAL_ACTIONS.financeBooksDeclare, APPROVAL_ACTIONS.financeBooksRetire,
  APPROVAL_ACTIONS.financePayableBill, APPROVAL_ACTIONS.financePayableCredit,
  APPROVAL_ACTIONS.financePayablePayment, APPROVAL_ACTIONS.financePayableReversal,
  APPROVAL_ACTIONS.financePayableReverseCredit, APPROVAL_ACTIONS.financePayableVoidBill,
  APPROVAL_ACTIONS.financeNativeRecordSettlement, APPROVAL_ACTIONS.financeNativeConfigureIssuer,
  APPROVAL_ACTIONS.financeNativeCreateSeries, APPROVAL_ACTIONS.financeNativeAllocate,
  APPROVAL_ACTIONS.financeNativeReverseAllocation, APPROVAL_ACTIONS.financeNativeRecordRefund,
  APPROVAL_ACTIONS.financeNativeRecordDispute, APPROVAL_ACTIONS.financeNativeResolveDispute,
  APPROVAL_ACTIONS.financeNativeRemapInvoice, APPROVAL_ACTIONS.financeNativeRemapCredit,
  APPROVAL_ACTIONS.financeNativePrepareInvoice,
  APPROVAL_ACTIONS.financeNativePrepareCredit, APPROVAL_ACTIONS.financeNativeIssueInvoice,
  APPROVAL_ACTIONS.financeNativeIssueCredit, APPROVAL_ACTIONS.financeNativeSendInvoice,
  APPROVAL_ACTIONS.financeNativeSendCredit, APPROVAL_ACTIONS.financeNativeInvoiceAvailability,
  APPROVAL_ACTIONS.financeNativeCreditAvailability, APPROVAL_ACTIONS.financeNativeInvoiceResponsibility,
  APPROVAL_ACTIONS.financeNativeCreditResponsibility, APPROVAL_ACTIONS.financeNativeInvoiceRetention,
  APPROVAL_ACTIONS.financeNativeCreditRetention,
] as const
export type FinanceProposalApprovalAction = (typeof FINANCE_PROPOSAL_APPROVAL_ACTIONS)[number]
export const isFinanceProposalApprovalAction = (action: string): action is FinanceProposalApprovalAction =>
  FINANCE_PROPOSAL_APPROVAL_ACTIONS.some(candidate => candidate === action)

/** Cards and approval reads keep the existing action labels understood by installed clients. */
export const approvalDisplayAction = (action: string): string => {
  if (action === APPROVAL_ACTIONS.knowledgePagePublishV2) return APPROVAL_ACTIONS.knowledgePagePublish
  if (action === APPROVAL_ACTIONS.ticketCodingDecision || action === APPROVAL_ACTIONS.platformSkillPublish) {
    return APPROVAL_ACTIONS.toolInvoke
  }
  return action
}

/** The same vocabulary as a zod schema, for the card metadata below. */
export const APPROVAL_ACTION_VALUES = Object.values(APPROVAL_ACTIONS) as [
  ApprovalAction,
  ...ApprovalAction[],
]
export const ApprovalActionSchema = z.enum(APPROVAL_ACTION_VALUES)

/**
 * The subset whose approval *does* something once a human says yes — the
 * cases of the effect switch in `approval-effects.ts`.
 *
 * Every member of `APPROVAL_ACTIONS` belongs to exactly one of this set and
 * `EFFECT_FREE_APPROVAL_ACTIONS`, or completes inline through the owning approval
 * transaction. Adding an action means choosing which, and
 * the schemas test for this file pins the partition so the two cannot drift.
 */
export const APPROVAL_EFFECT_ACTIONS: readonly ApprovalAction[] = [
  APPROVAL_ACTIONS.agentTodoTemplatePublish,
  APPROVAL_ACTIONS.knowledgePagePublish,
  APPROVAL_ACTIONS.knowledgePagePublishV2,
  APPROVAL_ACTIONS.toolInvoke,
  APPROVAL_ACTIONS.deepCrmToolContinue,
  APPROVAL_ACTIONS.clientsServiceRun,
  APPROVAL_ACTIONS.clientsBatchSend,
  APPROVAL_ACTIONS.clientsRecordApply,
]

/**
 * The subset whose approval is deliberately the whole effect: a human saying
 * yes IS the outcome and there is no follow-up mutation to dispatch.
 * Membership is what excuses an action from the effect switch;
 * anything in neither set is unrecognised and fails loudly there.
 */
export const EFFECT_FREE_APPROVAL_ACTIONS: readonly ApprovalAction[] = [APPROVAL_ACTIONS.ticketCodingDecision]

/** The signed-in decision and publication commit together, without a background effect. */
export const INLINE_APPROVAL_ACTIONS: readonly ApprovalAction[] = [APPROVAL_ACTIONS.platformSkillPublish]

/** Recorded by delivery independently of the human decision and free-text resolution note. */
export const DocumentPublicationOutcomeSchema = z.enum(['published', 'changed', 'denied', 'missing', 'review_required', 'processing', 'unknown'])
export type DocumentPublicationOutcome = z.infer<typeof DocumentPublicationOutcomeSchema>

/**
 * An approval-gate request as the client sees it. Lives here — not
 * `api/src/contracts/approvals.ts` — because the admin (which renders the
 * approvals surface) has no import path into `api/src`; the API contract
 * file re-exports this schema so route handlers keep one import surface
 * (docs/architecture.md, "shared runtime schemas").
 *
 * Deliberately omits `continuationToken`: that field is a resume secret on
 * the Prisma row and must never reach the client. Its absence here is what
 * makes that guarantee enforceable rather than merely true by convention.
 */
export const ApprovalRequestRecordSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  projectId: z.string().uuid().nullable(),
  teamId: z.string().uuid().nullable(),
  channelId: z.string().uuid().nullable(),
  taskId: z.string().uuid().nullable(),
  runId: z.string().uuid().nullable(),
  /// Null exactly when `agentAccessCredentialId` is set: a request opened
  /// through the MCP endpoint has no `Agent` row behind it.
  agentId: z.string().uuid().nullable(),
  agentAccessCredentialId: z.string().uuid().nullable(),
  requesterId: z.string().uuid(),
  // A persisted row outlives the vocabulary above: an approval written before
  // an action was retired must still render, so the read model stays lenient
  // while the write side (`CreateApprovalInput`, the gate metadata below) is
  // closed.
  action: z.string(),
  reason: z.string(),
  context: z.record(z.string(), z.unknown()).nullable(),
  status: z.string(),
  resolverId: z.string().uuid().nullable(),
  resolvedAt: TimestampSchema.nullable(),
  resolution: z.string().nullable(),
  resolutionNote: z.string().nullable(),
  documentPublicationOutcome: DocumentPublicationOutcomeSchema.optional(),
  requiredApproverRole: z.string().nullable(),
  toolName: z.string().nullable(),
  expiresAt: TimestampSchema,
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
})
export type ApprovalRequestRecord = z.infer<typeof ApprovalRequestRecordSchema>

/**
 * `ApprovalRequest.context` — what a person sees on the card. Kinds with a
 * typed block name it here; any other keys a door writes (a publish request's
 * page and version) pass through as they always have.
 */
export const ApprovalContextSchema = z.object({
  deepCrm: DeepCrmApprovalContextSchema.optional(),
}).passthrough()
export type ApprovalContext = z.infer<typeof ApprovalContextSchema>

/**
 * `ApprovalRequest.resumeState` — server-only, never presented: the parked
 * run's actor and frozen call, and for a DeepCRM continuation the call DeepCRM
 * must see re-issued with its `requestState` echoed.
 */
export const FrozenMailboxSignedBodySchema = z.object({
  text: z.string(),
  html: z.string().optional(),
  inlineImages: EmailInlineImagesSchema.optional(),
}).strict()

export const ApprovalResumeStateSchema = z.object({
  actorContext: AuthorizedActionContextSchema,
  args: z.record(z.unknown()),
  interactive: z.boolean(),
  messageId: z.string().min(1),
  deepCrm: DeepCrmApprovalResumeStateSchema.optional(),
  signedMail: FrozenMailboxSignedBodySchema.optional(),
}).strict()
export type ApprovalResumeState = z.infer<typeof ApprovalResumeStateSchema>

/** Stored on the card's request. Publication only consumes this exact page state. */
export const KnowledgePublicationReviewSchema = z.object({
  pageId: z.string().uuid(),
  spaceId: z.string().uuid(),
  versionId: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  draftRevision: z.number().int().nonnegative().optional(),
})
export type KnowledgePublicationReview = z.infer<typeof KnowledgePublicationReviewSchema>

export const ResolveApprovalBodySchema = z.object({
  resolution: z.enum(['approved', 'rejected']),
  note: z.string().max(2000).optional(),
  /** The outreach revision whose messages the person reviewed before pressing Send. */
  outreachReview: z.object({ expectedRevision: z.number().int().positive() }).strict().optional(),
}).strict()
export type ResolveApprovalBody = z.infer<typeof ResolveApprovalBodySchema>

/**
 * The card an approval is answered in.
 *
 * An approval lives in the conversation it came from and nowhere else: there
 * is no governance page to fall back to, so this metadata is the approval's
 * only doorway and every path that opens one writes it. It was previously
 * written inline by the run tool gate alone — the other creators
 * (`knowledge.page.publish` from a PA tool and from the MCP endpoint,
 * `agent.todo_template.publish`) opened a request
 * with no card at all, which is what left them reachable only from the list
 * that no longer exists.
 *
 * `toolName`, `runId` and `checkpointId` are set only by the run gate, which
 * is the one kind that suspends a run and has a checkpoint to resume from.
 * `action` is always present and is what the card renders from.
 */
export const ApprovalGateMetadataSchema = z.object({
  action: ApprovalActionSchema,
  approvalId: z.string().min(1),
  checkpointId: z.string().min(1).optional(),
  runId: z.string().min(1).optional(),
  status: z.enum(['pending', 'approved', 'cancelled', 'expired', 'rejected']),
  toolName: z.string().min(1).optional(),
})
export type ApprovalGateMetadata = z.infer<typeof ApprovalGateMetadataSchema>

/**
 * Where an approval's card was posted, and why there.
 *
 * `origin` is the thread the run was already speaking in — which is also the
 * requester's thread for a delegated run, because a sub-agent run and a peer
 * delegation are both created on their parent's `threadId` rather than in a
 * conversation of their own. `assistant` is the approver's own Personal
 * Assistant conversation, used when there is no originating channel (a paired
 * MCP credential has none) or when the person who must answer cannot see the
 * one there is (an owner-gated proposal raised in a channel they are not in).
 */
export const ApprovalCardPlacementSchema = z.enum(['origin', 'assistant'])
export type ApprovalCardPlacement = z.infer<typeof ApprovalCardPlacementSchema>
