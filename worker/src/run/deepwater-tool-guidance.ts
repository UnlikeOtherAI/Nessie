import { LedgerScopeResultSchema } from '@nessie/schemas'

/**
 * What an agent reads beside a DeepWater tool result, written by the run
 * binder (Water plan nessie.md §7.4, amendments N1.5, N7, amendments-fable F8).
 * Structural text only: it never quotes the brief, the planner or the report,
 * and names tools by the names the agent sees.
 */

/** After `research_scope_start` or `research_scope_reply` was accepted (F8). */
export const plannerWorkingGuidance = (researchId: string): string => [
  `DeepWater's research planner is working on this brief (research id ${researchId}).`,
  'You will be woken here when it answers — tell the person that now, then end your turn.',
  'Do not poll for the answer.',
].join(' ')

/** A replay can return a settled turn or an already launched research. */
export const plannerResultGuidance = (structured: unknown): string => {
  const parsed = LedgerScopeResultSchema.safeParse(structured)
  if (!parsed.success) return [
    'DeepWater did not return a readable brief outcome; the request may have been accepted.',
    'Read mcp_research_scope_get before sending another reply or launching.',
    'Do not repeat the message as a new planner turn.',
  ].join(' ')
  const result = parsed.data
  if (result.status !== 'drafting') return [
    `DeepWater research ${result.id} is ${result.status}.`,
    'Use that state when telling the person what happened; do not open another brief for this request.',
  ].join(' ')
  if (result.turn?.status === 'pending' || result.turn?.status === 'dispatching') {
    return plannerWorkingGuidance(result.id)
  }
  if (result.turn?.status === 'complete') return [
    "DeepWater's research planner has replied.",
    'Read mcp_research_scope_get with include_transcript: true to see its answer and the current brief.',
    "Answer the person's question in their language and preserve their requested research settings.",
    'Do not wait for another planner answer or send the same message again.',
  ].join(' ')
  if (result.turn?.status === 'failed') return [
    "DeepWater's research planner could not finish this turn.",
    'Read mcp_research_scope_get with include_transcript: true and explain the reported failure to the person.',
    result.turn.retryable
      ? 'A new planner turn can be requested, but do not silently repeat a paid turn.'
      : 'Do not retry this turn automatically.',
  ].join(' ')
  return 'Read mcp_research_scope_get with include_transcript: true to check the current brief before continuing.'
}

/**
 * `research_scope_start` threw or answered outside its contract: Ledger may
 * have opened the brief, and the watch finds it by replaying this very call
 * (N1.5). A second start would open a second brief.
 */
export const scopeStartUncertainGuidance = [
  'DeepWater did not confirm this research brief, but it may have started.',
  'You will be woken here when DeepWater\'s research planner answers.',
  'Do not call mcp_research_scope_start again for this request.',
].join(' ')

/** A lost mutation response is not proof that a new paid turn is safe. */
export const mutationUncertainGuidance = (toolName: string): string => [
  `DeepWater did not confirm mcp_${toolName}; it may have accepted the action.`,
  toolName === 'research_cancel'
    ? 'Read mcp_research_status to reconcile the outcome before claiming cancellation.'
    : 'Read mcp_research_scope_get with include_transcript: true to reconcile the outcome.',
  'Do not repeat this action under a new tool-call id or open another research brief.',
  'Tell the person the outcome is not yet confirmed.',
].join(' ')

/**
 * Ledger refused `research_scope_launch` and put the brief back to drafting
 * (amendments L3): the research did not start.
 */
export const launchRefusedGuidance = [
  'DeepWater did not start this research, so its brief is still being agreed.',
  'Read it with mcp_research_scope_get before you launch it again,',
  'and tell the person if it cannot be launched.',
].join(' ')

/** A binder refusal the agent must not retry, with its code first for the model's own logic. */
export const deepWaterToolRefusal = (code: string, message: string): string => `${code}: ${message}`
