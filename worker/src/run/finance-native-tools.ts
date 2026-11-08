import { FinanceNativeAgentReadSchema, FinanceNativeAgentRecoverSchema } from '@nessie/schemas/finance-native-agent'
import { financeNativeSourceBinding, consumeFinanceNativeSourceDelivery,
  retireFinanceNativeSourceDelivery } from '@nessie/runtime/finance-native-source'
import { isConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import type { ToolSchemaDescriptor } from '@nessie/runtime'
import { ToolOriginalEvidenceError } from './tool-original-output.js'
import { truncateToolResult } from './tool-util.js'
import type { AgenticToolResult, BuiltinToolRuntimeContext } from './tool-types.js'

export const FINANCE_NATIVE_READ_TOOL = 'finance_native_read'
export const FINANCE_NATIVE_RECOVER_TOOL = 'finance_native_recover'
export const FINANCE_NATIVE_TOOL_INPUT_SCHEMAS = Object.freeze({
  [FINANCE_NATIVE_READ_TOOL]: FinanceNativeAgentReadSchema,
  [FINANCE_NATIVE_RECOVER_TOOL]: FinanceNativeAgentRecoverSchema,
})
/** Definitions are kept out of the global catalogue until parent integration and runtime acceptance. */
export const FINANCE_NATIVE_TOOL_DESCRIPTORS: readonly ToolSchemaDescriptor[] = [
  { toolName: FINANCE_NATIVE_READ_TOOL,
    description: 'Read an exact native invoice or credit commercial record, or an explicit issuer configuration version. '
      + 'The result is historical commercial evidence. It supplies no current balance, CRM profile, file content or '
      + 'customer delivery claim. After source retirement or a worker restart, request a fresh read in a new live turn; '
      + 'a stored source tag cannot reopen the old result.',
    inputSchema: { type: 'object', properties: {
      kind: { type: 'string', enum: ['document', 'issuer_configuration'] }, ledgerId: { type: 'string', format: 'uuid' },
      documentId: { type: 'string', format: 'uuid' }, documentKind: { type: 'string', enum: ['invoice', 'credit'] },
      issuerId: { type: 'string', format: 'uuid' }, version: { type: 'integer', minimum: 1 },
    }, required: ['kind', 'ledgerId'], additionalProperties: false } },
  { toolName: FINANCE_NATIVE_RECOVER_TOOL,
    description: 'Read the committed receipt for one exact native operation ledger, key and action with current view '
      + 'permission. Use this after response loss; never submit a replacement operation or key to learn its outcome. '
      + 'An unavailable result does not prove non-acceptance. This operation performs no financial mutation.',
    inputSchema: { type: 'object', properties: { ledgerId: { type: 'string', format: 'uuid' },
      key: { type: 'string', format: 'uuid' }, action: { type: 'string', enum: FinanceNativeAgentRecoverSchema.shape.action.options } }, required: ['ledgerId', 'key', 'action'], additionalProperties: false } },
]

/** No substitute sink, serialized authority or default grant can bootstrap this machine-only doorway. */
export const runFinanceNativeTool = async (toolName: string, args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext): Promise<AgenticToolResult> => {
  const base = { inputSummary: 'Native Finance read', success: false }
  const parsed = toolName === FINANCE_NATIVE_READ_TOOL ? FinanceNativeAgentReadSchema.safeParse(args)
    : toolName === FINANCE_NATIVE_RECOVER_TOOL ? FinanceNativeAgentRecoverSchema.safeParse(args) : null
  if (!parsed?.success) return { ...base, correctable: true, failureKind: 'invalid_arguments',
    output: 'Native Finance arguments are invalid.' }
  const sink = context.consumedSources, actor = context.actorContext
  // These comparisons describe placement only; the API adapter consumes actual human/run/tool authority.
  if (!context.financeNativeAgent || !sink || !isConsumedSourceSink(sink)
    || actor.tenant.organizationId !== context.channel.organizationId
    || actor.tenant.teamId !== (context.channel.owningTeamId ?? context.channel.teamId)
    || actor.actionContext.agentId !== context.agentId || actor.actionContext.toolId !== toolName
    || actor.actionContext.channelId !== context.channel.id || actor.actionContext.threadId !== context.run.threadId)
    return { ...base, output: 'Native Finance is unavailable in this run.' }
  let prepared: Awaited<ReturnType<typeof context.financeNativeAgent.prepareRead>> | undefined
  try {
    context.signal?.throwIfAborted()
    prepared = toolName === FINANCE_NATIVE_READ_TOOL
      ? await context.financeNativeAgent.prepareRead(actor,
        FinanceNativeAgentReadSchema.parse(args), { runId: context.run.id })
      : await context.financeNativeAgent.prepareRecovery(actor,
        FinanceNativeAgentRecoverSchema.parse(args), { runId: context.run.id })
    context.signal?.throwIfAborted()
    await consumeFinanceNativeSourceDelivery(context.prisma, prepared.delivery, sink,
      financeNativeSourceBinding(actor, context.run.id))
    const result = await prepared.read()
    // Serialization may execute trusted object accessors; do it before the final held-output recheck.
    const output = JSON.stringify(result)
    if (typeof output !== 'string') throw new Error('Native Finance returned no structured result')
    context.signal?.throwIfAborted()
    await prepared.recheck()
    return { ...base, output: truncateToolResult(output), success: true }
  } catch (error) {
    if (prepared) retireFinanceNativeSourceDelivery(prepared.delivery)
    if (error instanceof ToolOriginalEvidenceError) throw error
    // Source/domain diagnostics may contain protected facts. Never echo raw errors or infer non-acceptance.
    return { ...base, output: JSON.stringify({ status: 'unavailable', reason: 'source_unavailable',
      recovery: 'explicit_fresh_read_required', outcome: 'not_asserted' }) }
  }
}

export const dispatchFinanceNativeTool = (toolName: string, args: Record<string, unknown>,
  context: BuiltinToolRuntimeContext): Promise<AgenticToolResult> | null =>
  toolName === FINANCE_NATIVE_READ_TOOL || toolName === FINANCE_NATIVE_RECOVER_TOOL
    ? runFinanceNativeTool(toolName, args, context) : null
