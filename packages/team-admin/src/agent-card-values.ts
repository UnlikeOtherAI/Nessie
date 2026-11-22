import {
  AGENT_CARD_DEFAULT_INPUT_MAX_CHARS,
  agentCardFieldIsVisible,
  AGENT_CARD_OWN_ANSWER_MAX_CHARS,
  AgentPortraitCardValuesSchema,
  choiceAllowsOwnAnswer,
  type AgentCardChoiceBlock,
  type AgentCardSpec,
} from '@nessie/schemas'

/**
 * Validating what a person submitted against the card the agent posted.
 *
 * Server-side and total: the client renders the same spec, but a press is an
 * API call and the browser is not the authority on which fields exist. Every
 * refusal names the field as the card labels it, because the sentence is shown
 * beside the form the person is filling in.
 */

export class AgentCardValueError extends Error {
  constructor(
    message: string,
    readonly fieldKeys: string[],
  ) {
    super(message)
    this.name = 'AgentCardValueError'
  }
}

/** One field's answer. A list only for a multiple choice, and only of option values. */
export type AgentCardValue = string | number | boolean | string[]

export type ValidatedAgentCardSubmission = {
  values: Record<string, AgentCardValue>
  /** Key → the person's own words for a choice that allows them. Never in `values`. */
  ownAnswers: Record<string, string>
  secrets: Record<string, string>
}

type InputBlock = Extract<AgentCardSpec['blocks'][number], { type: 'input' }>

const coerce = (input: unknown, block: InputBlock): string | number | boolean => {
  const name = `"${block.label}"`
  // A list is a multiple choice's answer; every other field takes one value.
  if (Array.isArray(input)) throw new AgentCardValueError(`${name} takes one answer, not a list.`, [block.key])
  if (block.input === 'checkbox') {
    if (typeof input !== 'boolean') throw new AgentCardValueError(`${name} must be yes or no.`, [block.key])
    return input
  }
  if (block.input === 'number') {
    const numeric = typeof input === 'number' ? input : Number(input)
    if (!Number.isFinite(numeric)) throw new AgentCardValueError(`${name} must be a number.`, [block.key])
    return numeric
  }
  if (typeof input !== 'string') throw new AgentCardValueError(`${name} must be text.`, [block.key])
  const trimmed = input.trim()
  if (trimmed.length > (block.maxLength ?? AGENT_CARD_DEFAULT_INPUT_MAX_CHARS)) {
    throw new AgentCardValueError(`${name} is too long.`, [block.key])
  }
  if (block.input === 'select' && !(block.options ?? []).some((option) => option.value === trimmed)) {
    throw new AgentCardValueError(`${name} is not one of the offered options.`, [block.key])
  }
  if (block.input === 'date' && Number.isNaN(Date.parse(trimmed))) {
    throw new AgentCardValueError(`${name} must be a date.`, [block.key])
  }
  return trimmed
}

const isAbsent = (raw: unknown): boolean => raw === undefined || raw === null || raw === ''

type ChoiceAnswer = { answered: boolean; ownAnswer?: string; value?: string | string[] }

/**
 * A choice's answer arrives in two places so that what a person typed is
 * never taken for an option: `values[key]` holds option values only — one for
 * a single choice, a list of distinct ones for a multiple choice — and
 * `ownAnswers[key]` their own words. A single choice takes exactly one of the
 * two; a multiple choice takes either or both.
 */
const validateChoice = (block: AgentCardChoiceBlock, raw: unknown, own: unknown): ChoiceAnswer => {
  const name = `"${block.label}"`
  const refuse = (message: string): never => {
    throw new AgentCardValueError(message, [block.key])
  }
  let ownAnswer: string | undefined
  if (own !== undefined) {
    if (!choiceAllowsOwnAnswer(block)) refuse(`${name} takes one of the listed answers only.`)
    ownAnswer = typeof own === 'string' ? own.trim() : ''
    if (ownAnswer.length === 0 || ownAnswer.length > AGENT_CARD_OWN_ANSWER_MAX_CHARS) {
      refuse(`Your own answer to ${name} must be 1 to ${AGENT_CARD_OWN_ANSWER_MAX_CHARS} characters.`)
    }
  }
  const offered = new Set(block.options.map((option) => option.value))
  let value: string | string[] | undefined
  if (block.mode === 'single') {
    if (Array.isArray(raw)) refuse(`${name} takes one answer, not a list.`)
    if (!isAbsent(raw)) {
      const chosen = typeof raw === 'string' ? raw.trim() : ''
      if (!offered.has(chosen)) refuse(`${name} has no answer like that; choose one of the listed answers.`)
      value = chosen
    }
    if (value !== undefined && ownAnswer !== undefined) {
      refuse(`Choose one answer to ${name} or type your own, not both.`)
    }
  } else {
    if (!isAbsent(raw) && !Array.isArray(raw)) refuse(`${name} takes a list of the listed answers.`)
    const chosen = (Array.isArray(raw) ? raw : []).map((entry) => (typeof entry === 'string' ? entry.trim() : ''))
    if (chosen.some((entry) => !offered.has(entry))) {
      refuse(`${name} has an answer that is not listed; choose from the listed answers.`)
    }
    if (new Set(chosen).size !== chosen.length) refuse(`${name} has the same answer chosen twice.`)
    if (chosen.length > 0) value = chosen
  }
  return {
    answered: value !== undefined || ownAnswer !== undefined,
    ...(ownAnswer === undefined ? {} : { ownAnswer }),
    ...(value === undefined ? {} : { value }),
  }
}

/**
 * A `submits: false` action ignores inputs entirely — a half-filled form must
 * still be dismissable, which is the whole point of Cancel.
 */
export const validateAgentCardSubmission = (input: {
  spec: AgentCardSpec
  actionKey: string
  values: Record<string, unknown>
  ownAnswers?: Record<string, string>
  secrets: Record<string, string>
}): ValidatedAgentCardSubmission => {
  const action = input.spec.actions.find((candidate) => candidate.key === input.actionKey)
  if (!action) throw new AgentCardValueError('That button is not on this card.', [])
  if (action.href && !action.submits && !action.collectsValues) {
    throw new AgentCardValueError('This link opens a page; it does not answer the card.', [])
  }

  if (!action.submits && !action.collectsValues) return { ownAnswers: {}, secrets: {}, values: {} }

  const portrait = input.spec.blocks.find((block) => block.type === 'portrait')
  if (portrait) {
    const parsed = AgentPortraitCardValuesSchema.safeParse(input.values)
    if (!parsed.success || !portrait.styles.includes(parsed.data.portraitStyle)
      || Object.keys(input.secrets).length || Object.keys(input.ownAnswers ?? {}).length) {
      throw new AgentCardValueError('Choose an available portrait style and review its details.', ['portraitStyle'])
    }
    return { ownAnswers: {}, secrets: {}, values: Object.fromEntries(Object.entries(parsed.data)) }
  }

  const inputBlocks = input.spec.blocks.flatMap((block) => (block.type === 'input' ? [block] : []))
  const choiceBlocks = input.spec.blocks.flatMap((block) => (block.type === 'choice' ? [block] : []))
  const secretBlocks = input.spec.blocks.flatMap((block) => (block.type === 'secret' ? [block] : []))
  const submittedOwnAnswers: Record<string, unknown> = input.ownAnswers ?? {}

  const knownKeys = new Set([...inputBlocks, ...choiceBlocks, ...secretBlocks].map((block) => block.key))
  const unknown = [
    ...Object.keys(input.values),
    ...Object.keys(input.secrets),
  ].filter((key) => !knownKeys.has(key))
  if (unknown.length > 0) {
    throw new AgentCardValueError(`This card has no field named ${unknown.join(', ')}.`, unknown)
  }
  // Own words answer a question with listed answers, and nothing else.
  const choiceKeys = new Set(choiceBlocks.map((block) => block.key))
  const strayOwnAnswers = Object.keys(submittedOwnAnswers).filter((key) => !choiceKeys.has(key))
  if (strayOwnAnswers.length > 0) {
    throw new AgentCardValueError(
      `Only a question with listed answers takes your own answer, and this card has none named ${strayOwnAnswers.join(', ')}.`,
      strayOwnAnswers,
    )
  }

  const values: Record<string, AgentCardValue> = {}
  const ownAnswers: Record<string, string> = {}
  const missing: { key: string; label: string }[] = []
  const controllers = new Set(inputBlocks.flatMap(block => block.showWhen ? [block.showWhen.field] : []))
  for (const block of inputBlocks) {
    // The schema requires each controller to precede its dependent. Evaluate
    // the condition against the same validated values that the receipt records.
    if (!agentCardFieldIsVisible(block, values)) continue
    const submitted = Object.hasOwn(input.values, block.key)
    const controller = controllers.has(block.key)
    const fallback = controller && !block.required ? block.default : undefined
    const raw = submitted ? input.values[block.key] : fallback
    // A select can be cleared. A submitted checkbox controller must be boolean.
    if (isAbsent(raw) && !(controller && submitted && block.input === 'checkbox')) {
      if (action.submits && block.required) missing.push(block)
      continue
    }
    values[block.key] = coerce(raw, block)
  }

  // A choice is always answered when its card is submitted: an agent that
  // wants it optional adds an action that does not submit.
  for (const block of choiceBlocks) {
    const answer = validateChoice(block, input.values[block.key], submittedOwnAnswers[block.key])
    if (answer.value !== undefined) values[block.key] = answer.value
    if (answer.ownAnswer !== undefined) ownAnswers[block.key] = answer.ownAnswer
    if (action.submits && !answer.answered) missing.push(block)
  }

  const secrets: Record<string, string> = {}
  for (const block of secretBlocks) {
    if (action.collectsValues) continue
    const raw = input.secrets[block.key]
    // Every declared secret must be supplied on a submitting press: a card that
    // asks for a credential and stores nothing has silently failed its purpose.
    if (raw === undefined || raw.trim() === '') {
      missing.push(block)
      continue
    }
    secrets[block.key] = raw
  }

  if (missing.length > 0) {
    throw new AgentCardValueError(
      `Please fill in: ${missing.map((field) => field.label).join(', ')}.`,
      missing.map((field) => field.key),
    )
  }

  return { ownAnswers, secrets, values }
}
