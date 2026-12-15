import { TOOL_GROUP_EVALUATION_SELECTOR_JSON_SCHEMA, ToolGroupEvaluationSuiteIdSchema } from '@nessie/schemas'

type Transport = {
  manifest: () => Promise<unknown>
  suites: () => Promise<unknown>
  createCampaign: (input: unknown) => Promise<unknown>
  campaigns: (input: unknown) => Promise<unknown>
  campaign: (input: unknown) => Promise<unknown>
  prepareCampaign: (input: unknown) => Promise<unknown>
  run: (input: unknown) => Promise<unknown>
  read: (input: unknown) => Promise<unknown>
  reconcile: (input: unknown) => Promise<unknown>
  reconcileLegacy: (input: unknown) => Promise<unknown>
  legacy: (input: unknown) => Promise<unknown>
  readLegacy: (input: unknown) => Promise<unknown>
}
type Tool = {
  name: string; description: string; inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean; untrustedContentHint: boolean; consequentialHint: boolean }
  execute: (input: unknown, options: { signal: AbortSignal }) => Promise<unknown>
}
type ModelContext = { registerTool: (tool: Tool, options: { signal: AbortSignal }) => Promise<void> }
const uuid = { type: 'string', format: 'uuid' }
const params = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const empty = params({})
const noInput = (input: unknown) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length) {
    throw new Error('Only an empty input is accepted.')
  }
}
const campaignCreate = params({
  suiteId: { type: 'string', enum: ToolGroupEvaluationSuiteIdSchema.options },
  trialIds: { type: 'array', items: uuid, minItems: 1, maxItems: 936, uniqueItems: true },
  lineage: { oneOf: [
    params({ kind: { const: 'initial' } }),
    params({ kind: { const: 'legacy-bank' }, bankHash: { type: 'string', pattern: '^[a-f0-9]{64}$' } }),
    params({ kind: { const: 'campaign' }, campaignId: uuid }),
  ] },
  creditBudgetIntent: params({ limitCredits: {
    type: 'string', pattern: '^(?:0|[1-9]\\d{0,13})(?:\\.\\d{1,6})?$',
    description: 'The whole-campaign cap explicitly selected by the human, in CREDIT. No default or currency conversion.',
  } }),
})
const definitions = [
  { name: 'tool_group_evaluation_manifest',
    description: 'Read the original fixed synthetic bank. No model call or real handler runs.',
    inputSchema: empty, readOnly: true,
    execute: (transport: Transport, input: unknown) => { noInput(input); return transport.manifest() } },
  { name: 'tool_group_evaluation_trial',
    description: 'Read an existing original-bank receipt by its exact selector. Legacy claims are read-only; no inference runs.',
    inputSchema: TOOL_GROUP_EVALUATION_SELECTOR_JSON_SCHEMA, readOnly: true,
    execute: (transport: Transport, input: unknown) => transport.legacy(input) },
  { name: 'tool_group_evaluation_result',
    description: 'Read your selected-team original-bank receipt. This never dispatches inference.',
    inputSchema: params({ trialId: uuid }), readOnly: true,
    execute: (transport: Transport, input: unknown) => transport.readLegacy(input) },
  { name: 'tool_group_evaluation_suites',
    description: 'Read server-compiled suites, exact models, pinned rubric and stable trial selectors. No inference runs.',
    inputSchema: empty, readOnly: true,
    execute: (transport: Transport, input: unknown) => { noInput(input); return transport.suites() } },
  { name: 'tool_group_evaluation_campaign_create',
    description: 'Admit a new fixed-suite experiment with explicit lineage and server-owned campaign identity. '
      + 'Require the human-selected whole-campaign CREDIT cap exactly; never guess it or convert another currency. '
      + 'No inference runs at creation. If the response is lost, read campaign history; never automatically retry creation.',
    inputSchema: campaignCreate, readOnly: false,
    execute: (transport: Transport, input: unknown) => transport.createCampaign(input) },
  { name: 'tool_group_evaluation_campaigns',
    description: 'Read your selected-team campaign history with opaque cursor pagination, including after a lost creation response. '
      + 'Read each candidate plan to reconcile it; history never creates a campaign or dispatches inference.',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      cursor: { type: 'string', minLength: 1, maxLength: 200 },
      limit: { type: 'integer', minimum: 1, maximum: 100 },
      direction: { type: 'string', enum: ['forward', 'backward'] },
    } }, readOnly: true,
    execute: (transport: Transport, input: unknown) => transport.campaigns(input) },
  { name: 'tool_group_evaluation_campaign',
    description: 'Read one owned campaign, its pinned plan, immutable CREDIT intent and safe funding state. '
      + 'Ready confirms canonical policy preparation only; paid dispatch still needs fresh Ledger/UOA admission.',
    inputSchema: params({ campaignId: uuid }), readOnly: true,
    execute: (transport: Transport, input: unknown) => transport.campaign(input) },
  { name: 'tool_group_evaluation_campaign_prepare',
    description: 'Explicitly prepare the same saved campaign identity and immutable human-selected CREDIT cap. '
      + 'No inference runs and no cap, origin or owner can change. After a lost response, read that campaign; '
      + 'an explicit same-ID preparation may reconcile policy state. Never automatically retry or create another campaign.',
    inputSchema: params({ campaignId: uuid }), readOnly: false,
    execute: (transport: Transport, input: unknown) => transport.prepareCampaign(input) },
  { name: 'tool_group_evaluation_campaign_trial',
    description: 'Execute one admitted campaign selector, at most eight billed calls and 16384 requested output tokens total. '
      + 'No business handler runs. An existing permanent claim is read without redispatch. '
      + 'After a lost response, use tool_group_evaluation_campaign_result; never infer that the provider did not accept the call.',
    inputSchema: params({ campaignId: uuid, trialId: uuid }), readOnly: false,
    execute: (transport: Transport, input: unknown) => transport.run(input) },
  { name: 'tool_group_evaluation_campaign_result',
    description: 'Read one owned campaign claim, including running or uncertain outcomes after a lost response. '
      + 'Reading never dispatches inference, retries a claim or asserts billing settlement.',
    inputSchema: params({ campaignId: uuid, trialId: uuid }), readOnly: true,
    execute: (transport: Transport, input: unknown) => transport.read(input) },
  { name: 'tool_group_evaluation_campaign_reconcile',
    description: 'Collect authoritative usage evidence for one owned campaign claim and its saved invocation ID. '
      + 'Return only a safe audited evidence receipt. Unknown stays unknown without proof; no inference or claim redispatch runs.',
    inputSchema: params({ campaignId: uuid, trialId: uuid,
      invocationId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,200}$' } }), readOnly: false,
    execute: (transport: Transport, input: unknown) => transport.reconcile(input) },
  { name: 'tool_group_evaluation_reconcile',
    description: 'Collect authoritative usage evidence for one owned original-bank receipt and its saved invocation ID. '
      + 'Original claims remain unchanged. No caller proof, cost, settlement assertion or provider request is accepted.',
    inputSchema: params({ trialId: uuid, invocationId: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,200}$' } }),
    readOnly: false, execute: (transport: Transport, input: unknown) => transport.reconcileLegacy(input) },
]

/** Stable within one admitted scope; a rotating token updates the transport without replacing native handles. */
export const registerToolGroupEvaluationWebMcp = async (
  document: Document, transport: Transport | (() => Transport), scopeSignal?: AbortSignal,
) => {
  const context = (document as Document & { modelContext?: ModelContext }).modelContext
  if (!context?.registerTool || scopeSignal?.aborted) return () => undefined
  const currentTransport = typeof transport === 'function' ? transport : () => transport
  const owner = new AbortController()
  const retire = () => { scopeSignal?.removeEventListener('abort', retire); owner.abort() }
  scopeSignal?.addEventListener('abort', retire, { once: true })
  const assertActive = (signal?: AbortSignal) => {
    if (owner.signal.aborted || signal?.aborted) throw new Error('The evaluation page capability has expired.')
  }
  try {
    for (const definition of definitions) {
      assertActive()
      await context.registerTool({
        name: definition.name, description: definition.description, inputSchema: definition.inputSchema,
        annotations: { readOnlyHint: definition.readOnly, consequentialHint: !definition.readOnly,
          untrustedContentHint: true },
        execute: async (input, { signal }) => {
          assertActive(signal)
          // Browser cancellation retires the response, never the accepted server claim or its receipt.
          const result = await definition.execute(currentTransport(), input)
          assertActive(signal)
          return result
        },
      }, { signal: owner.signal })
    }
  } catch (error) { retire(); throw error }
  return retire
}
