import { hashJsonValue, type ProviderMessage } from '@nessie/runtime'
import { BoardResearchInputAuthoritySchema, type BoardResearchInputAuthority,
  PersonalInferenceInputAuthoritySchema, type PersonalInferenceInputAuthority } from '@nessie/schemas'
import type { ContextSourceReceipt } from './context-state-store.js'

/**
 * These labels name the adapter that turned a source into a provider-visible
 * component. They deliberately stay out of the provider payload: a host gets
 * model input, never a description of the material that produced it.
 */
export type ProviderInputSourceAdapter =
  | 'admitted_checkpoint'
  | 'assistant_output'
  | 'compaction'
  // The completion review's task, appended as the one user turn after the
  // answer it judges when the review continues the main call (`follow-up-review.ts`).
  | 'completion_review'
  | 'conversation'
  // A message that arrived in the run's conversation while it worked, read at
  // a boundary as context (`conversation-arrivals.ts`): any thread, any
  // sender, and never the person's newest request — the run reads it, and
  // whatever answers it is decided apart from this run.
  | 'conversation_update'
  | 'direct_prompt'
  | 'generated_utility'
  | 'global_catalogue'
  | 'catalogue_skill'
  | 'loop_instruction'
  | 'memory'
  | 'managed_view'
  // The assistant turn a pressed card button's prepared call stands in for
  // (`prepared-card-call.ts`): written by the agent when it posted the card.
  | 'prepared_action'
  | 'prompt_system'
  | 'secret_redaction'
  // A message the person sent while the run worked, taken at a boundary
  // (`run-steering.ts`): admitted like a trigger, and the newest request.
  | 'steering_message'
  // The turn after a tool batch that carries the images its results named
  // (`tool-images.ts`): tool output on a user turn, never the person.
  | 'tool_images'
  | 'tool_result'
  | 'wind_down'

// Stored on the context manifest. Signed provider proofs use the existing wire adapters.
export type ProviderInputOrigin = ProviderInputSourceAdapter | 'run_facts'

export type ProviderInputFinalization =
  | { kind: 'ready'; providerInput: ProvenancedProviderInput }
  | { kind: 'unclassified_input' }

type Coverage = {
  adapter: ProviderInputSourceAdapter
  token: object
  originAdapter?: ProviderInputOrigin
  sourceReceipts?: readonly ContextSourceReceipt[]
}

const componentCoverage = Symbol('localInferenceProviderInputCoverage')
const providerInputIssuer = Symbol('localInferenceProviderInputIssuer')

type CoveredProviderMessage = ProviderMessage & {
  [componentCoverage]?: Coverage
}

const deepFreeze = <Value>(value: Value): Value => {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

/** A sealed, dispatchable provider input. It cannot be object-literal forged. */
export class ProvenancedProviderInput {
  readonly #messages: ProviderMessage[]
  readonly #sourceComponents: Array<{ adapter: ProviderInputSourceAdapter; sourceReceipts: ContextSourceReceipt[] }>

  constructor(issuer: symbol, messages: ProviderMessage[]) {
    if (issuer !== providerInputIssuer) throw new Error('Provider input issuance is restricted.')
    this.#sourceComponents = deepFreeze(messages.map(message => {
      const coverage = coverageFor(message)
      if (!coverage) throw new Error('Provider component lacks source authority.')
      return { adapter: coverage.adapter, sourceReceipts: structuredClone([...(coverage.sourceReceipts ?? [])]) }
    }))
    this.#messages = deepFreeze(structuredClone(messages))
    Object.freeze(this)
  }

  inputAuthority(issuer: symbol, requestDigest: string, wireMessages: readonly unknown[],
    consumedReceipt: ContextSourceReceipt, contextReceipts: readonly ContextSourceReceipt[],
  ): PersonalInferenceInputAuthority | null {
    if (issuer !== providerInputIssuer || wireMessages.length !== this.#sourceComponents.length) return null
    const proof = PersonalInferenceInputAuthoritySchema.parse({ version: 1, recipient: 'openai_cloud', requestDigest,
      components: this.#sourceComponents.map((component, index) => ({ ...component,
        digest: hashJsonValue(wireMessages[index]) })), consumedReceipt, contextReceipts })
    if (Buffer.byteLength(JSON.stringify(proof), 'utf8') > 512 * 1024) {
      throw new Error('This personal source cannot admit the required context authority within its supported limit.')
    }
    return deepFreeze(proof)
  }

  boardInputAuthority(issuer: symbol, requestDigest: string, wireMessages: readonly unknown[],
    consumedReceipt: ContextSourceReceipt, contextReceipts: readonly ContextSourceReceipt[],
    references: { authorizationId: string; workId: string },
  ): BoardResearchInputAuthority | null {
    if (issuer !== providerInputIssuer || wireMessages.length !== this.#sourceComponents.length) return null
    const proof = BoardResearchInputAuthoritySchema.parse({ version: 1, recipient: 'board_research_local', requestDigest,
      ...references, components: this.#sourceComponents.map((component, index) => ({ ...component,
        digest: hashJsonValue(wireMessages[index]) })), consumedReceipt, contextReceipts })
    if (Buffer.byteLength(JSON.stringify(proof), 'utf8') > 512 * 1024) throw new Error('Board research input authority is too large.')
    return deepFreeze(proof)
  }

  read(issuer: symbol): ProviderMessage[] | null {
    return issuer === providerInputIssuer ? this.#messages : null
  }
}

/**
 * Source adapters call this at the moment their component enters a prompt.
 * The token is intentionally process-local and opaque: raw provider objects
 * cannot self-attest after an adapter forgot to cover them.
 */
export const coverProviderInputComponent = <Message extends ProviderMessage>(
  message: Message,
  adapter: ProviderInputSourceAdapter,
  sourceReceipts?: readonly ContextSourceReceipt[],
  originAdapter?: ProviderInputOrigin,
): Message => {
  if (coverageFor(message)) return message
  Object.defineProperty(message, componentCoverage, {
    configurable: false,
    enumerable: false,
    value: { adapter, originAdapter, token: Object.freeze({}), sourceReceipts: structuredClone(sourceReceipts) },
    writable: false,
  })
  return message
}

const coverageFor = (message: ProviderMessage): Coverage | undefined =>
  (message as CoveredProviderMessage)[componentCoverage]

/**
 * The adapter a message was admitted under, for a caller that must tell the
 * person's own turns from the `user`-role turns the run itself adds (a tool's
 * pictures, a loop instruction). Undefined for an unclassified message.
 */
export const providerInputAdapterOf = (message: ProviderMessage): ProviderInputSourceAdapter | undefined =>
  coverageFor(message)?.adapter

/** Original purpose for reviewers. The provider proof still names the projection adapter. */
export const providerInputOriginOf = (message: ProviderMessage): ProviderInputOrigin | undefined =>
  coverageFor(message)?.originAdapter ?? providerInputAdapterOf(message)

export const providerInputSourceReceiptsOf = (message: ProviderMessage): readonly ContextSourceReceipt[] | undefined =>
  coverageFor(message)?.sourceReceipts

/**
 * A pure transformation (redaction or legacy-note normalization) may retain
 * coverage only when its exact input was already covered. It cannot turn an
 * unclassified component into an authorised one.
 */
export const deriveProviderInputComponent = <Message extends ProviderMessage>(
  source: ProviderMessage,
  message: Message,
  adapter: ProviderInputSourceAdapter,
): Message => coverageFor(source)
  ? coverProviderInputComponent(message, adapter, coverageFor(source)?.sourceReceipts)
  : message

/**
 * The same, for a transformation that only takes images off a covered turn
 * (the prompt's image budget, a model that cannot see them): the turn keeps
 * the adapter it was admitted under.
 */
export const retainProviderInputComponent = <Message extends ProviderMessage>(
  source: ProviderMessage,
  message: Message,
): Message => {
  const coverage = coverageFor(source)
  return coverage
    ? coverProviderInputComponent(message, coverage.adapter, coverage.sourceReceipts, coverage.originAdapter)
    : message
}

/** Cover a generated utility prompt at its single construction boundary. */
export const coverGeneratedUtilityInput = (
  messages: ProviderMessage[],
): ProviderMessage[] => messages.map((message) =>
  coverProviderInputComponent(message, 'generated_utility'))

/**
 * Compaction is allowed to create a new transcript only from a wholly covered
 * source transcript. A failed source check deliberately leaves its output
 * unmarked, so the next local call reports `unclassified_input`.
 */
export const coverCompactedProviderInput = (
  source: ProviderMessage[],
  compacted: ProviderMessage[],
): ProviderMessage[] => source.length > 0 && source.every((message) => coverageFor(message))
  ? compacted.map((message) => coverProviderInputComponent(message, 'compaction',
    source.flatMap(component => [...(coverageFor(component)?.sourceReceipts ?? [])])))
  : compacted

/**
 * Finalization compares every ordered component with a distinct adapter token.
 * In particular, an empty message list never becomes an implicit public-only
 * proof, and reusing one covered object in two positions is rejected.
 */
export const finalizeProvenancedProviderInput = (
  messages: ProviderMessage[],
): ProviderInputFinalization => {
  if (messages.length === 0) return { kind: 'unclassified_input' }
  const coverageTokens = new Set<object>()
  for (const message of messages) {
    const coverage = coverageFor(message)
    if (!coverage || !coverage.adapter || !coverage.token || coverageTokens.has(coverage.token)) {
      return { kind: 'unclassified_input' }
    }
    coverageTokens.add(coverage.token)
  }
  if (coverageTokens.size !== messages.length) return { kind: 'unclassified_input' }

  const providerInput = new ProvenancedProviderInput(providerInputIssuer, messages)
  return { kind: 'ready', providerInput }
}

/** Opens only a handle issued by the finalizer; callers receive frozen bytes. */
export const openProvenancedProviderInput = (
  input: ProvenancedProviderInput,
): ProviderMessage[] | null => input instanceof ProvenancedProviderInput
  ? input.read(providerInputIssuer)
  : null

/** Trusted dispatch can retain content-free restrictions without retaining/opening prompt text later. */
export const retainPersonalProviderInputAuthority = (input: ProvenancedProviderInput,
  requestDigest: string, wireMessages: readonly unknown[], consumedReceipt: ContextSourceReceipt,
  contextReceipts: readonly ContextSourceReceipt[] = [],
): PersonalInferenceInputAuthority | null => input instanceof ProvenancedProviderInput
  ? input.inputAuthority(providerInputIssuer, requestDigest, wireMessages, consumedReceipt, contextReceipts) : null

/** Issued only from the same sealed provider input and admitted board source; no model-authored proof. */
export const retainBoardResearchProviderInputAuthority = (input: ProvenancedProviderInput,
  requestDigest: string, wireMessages: readonly unknown[], consumedReceipt: ContextSourceReceipt,
  contextReceipts: readonly ContextSourceReceipt[], references: { authorizationId: string; workId: string },
): BoardResearchInputAuthority | null => input instanceof ProvenancedProviderInput
  ? input.boardInputAuthority(providerInputIssuer, requestDigest, wireMessages, consumedReceipt,
    contextReceipts, references) : null
