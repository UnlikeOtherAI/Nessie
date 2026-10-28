import { TOOL_GROUP_EVALUATION_SELECTOR_JSON_SCHEMA } from '@nessie/schemas'

type Transport = {
  manifest: () => Promise<unknown>
  run: (input: unknown) => Promise<unknown>
  read: (input: unknown) => Promise<unknown>
}
type Tool = {
  name: string; description: string; inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
}
type ModelContext = { registerTool: (tool: Tool, options: { signal: AbortSignal }) => Promise<void> }

/** Native document-first registration, independent of the optional page-help pilot. Never installs a fake API. */
export const registerToolGroupEvaluationWebMcp = async (document: Document, transport: Transport) => {
  const context = (document as Document & { modelContext?: ModelContext }).modelContext
  if (!context?.registerTool) return () => undefined
  const owner = new AbortController()
  const definitions = [
    { name: 'tool_group_evaluation_manifest',
      description: 'Read the fixed synthetic tool-selection bank and exact stable trial selectors. No model call or real handler runs.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      readOnly: true, execute: (input: unknown) => {
        if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) {
          throw new Error('Only an empty manifest input is accepted.')
        }
        return transport.manifest()
      } },
    { name: 'tool_group_evaluation_trial',
      description: 'Run one fixed billed synthetic trial, at most eight model calls and 16384 requested output tokens total. '
        + 'No business handler runs. A repeated selector reads the durable receipt; a started/unsettled trial never runs again.',
      inputSchema: TOOL_GROUP_EVALUATION_SELECTOR_JSON_SCHEMA,
      readOnly: false, execute: transport.run },
    { name: 'tool_group_evaluation_result',
      description: 'Read your selected-team trial receipt after completion or a lost response. This never dispatches inference.',
      inputSchema: { type: 'object', properties: { trialId: { type: 'string', format: 'uuid' } },
        required: ['trialId'], additionalProperties: false },
      readOnly: true, execute: transport.read },
  ]
  try {
    for (const definition of definitions) await context.registerTool({
      name: definition.name, description: definition.description, inputSchema: definition.inputSchema,
      annotations: { readOnlyHint: definition.readOnly, consequentialHint: !definition.readOnly,
        untrustedContentHint: true },
      execute: (input, { signal }) => {
        if (owner.signal.aborted || signal.aborted) throw new Error('The evaluation page capability has expired.')
        // Once accepted, a lost/aborted browser response must leave the server claim intact for readback.
        return definition.execute(input)
      },
    }, { signal: owner.signal })
  } catch (error) { owner.abort(); throw error }
  return () => owner.abort()
}
