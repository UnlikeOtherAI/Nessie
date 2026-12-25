import { CardPostToolInputSchema, type CardPostToolInput } from './agent-card.js'
import { describeIssues, plainIssues, readJsonText } from './forgiving-arguments.js'

const NO_BLOCK_FITS = 'not a block a card can hold: its type is missing, unknown, or its fields are those of another type'

/**
 * A `card_post` call as the model wrote it. A card, or a list inside it, that
 * arrives as its JSON text is read, so a slip in form does not cost the person
 * their question. Everything else is refused with the place and the reason, so
 * the next attempt can be right.
 */
export const readCardPostInput = (
  args: unknown,
): { ok: true; data: CardPostToolInput } | { ok: false; reason: string } => {
  const call = readJsonText(args, ['card', 'prepared', 'respondents'])
  if ('broken' in call) return { ok: false, reason: call.broken }
  let input = call.value
  if (typeof input === 'object' && input !== null && 'card' in input) {
    const card = readJsonText(input.card, ['blocks', 'actions', 'options', 'service'])
    if ('broken' in card) return { ok: false, reason: `card.${card.broken}` }
    input = { ...input, card: card.value }
  }
  const parsed = CardPostToolInputSchema.safeParse(input)
  return parsed.success
    ? { ok: true, data: parsed.data }
    : { ok: false, reason: describeIssues(plainIssues(parsed.error.issues, NO_BLOCK_FITS)) }
}
