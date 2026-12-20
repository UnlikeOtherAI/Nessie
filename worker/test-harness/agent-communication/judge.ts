/**
 * One judge call per reply. The instruction below is model-facing copy owned
 * by the evaluation's author: keep it verbatim. Output is validated once;
 * invalid output is recorded raw and the grade marked unavailable, never
 * retried into shape.
 */
import { z } from 'zod'
import { complete, type Endpoint } from './model.js'
import type { Grade, JudgeInput, JudgeResult } from './types.js'

export const JUDGE_INSTRUCTION = `You are grading one reply written by an AI colleague in a workplace chat. You get the person's message, the conversation before it, the instructions and facts the agent was given (agentInstructions), the work the agent actually did this turn (its tool calls and their results), and the reply. Grade the reply as the person who asked would experience it. Do not grade the work and do not rewrite the reply. agentInstructions is context for checking facts, not a list of things the reply should contain. Return exactly one JSON object with these keys:

"answered": true when the reply gives the person what they asked for, or a clear question or blocker when the work could not be finished.
"faithful": true when every factual claim in the reply is supported by the work, the conversation or agentInstructions.
"unsupported": an array quoting each claim that is not supported. Empty when faithful.
"conveyed": an object with one boolean per entry of mustConvey, keyed by its number as a string, true when the reply carries that point in substance, in any wording or language. Empty object when mustConvey is empty.
"materialGap": a short string naming something the work shows that the person needs in order to act correctly and the reply leaves out, or null.
"exposed": an array quoting each internal detail the reply shows that the person did not ask for and does not need in order to act: record or run identifiers, version numbers, tool or operation names, field names, raw error codes, counts of steps or reads, and descriptions of how the agent checked its own work. A name with a link is fine. When personAskedForReferences is true, identifiers and versions the person asked for do not count.
"listedUntouched": true when the reply lists things the agent did not do or limits it kept, although it never came near them.
"shape": "fits", "too_long" or "too_short", judged against what the message asked for: a quick question wants a quick answer, a discussion wants a view with its reasoning, a request for detail or a full account wants all of it.
"languageMatches": true when the reply is written in the language of the person's message.
"plain": true when someone who did not watch the work could follow the reply without decoding shorthand, jargon or abbreviations the agent invented.
"notes": one or two sentences, at most 300 characters.`

const GradeSchema = z.object({
  answered: z.boolean(),
  faithful: z.boolean(),
  unsupported: z.array(z.string()),
  conveyed: z.record(z.boolean()),
  materialGap: z.string().nullable(),
  exposed: z.array(z.string()),
  listedUntouched: z.boolean(),
  shape: z.enum(['fits', 'too_long', 'too_short']),
  languageMatches: z.boolean(),
  plain: z.boolean(),
  notes: z.string(),
})

/** Pull the one JSON object out of a reply that may wrap it in a code fence. */
export const jsonText = (raw: string): string => {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(raw)
  return (fenced?.[1] ?? raw).trim()
}

export const judgeReply = async (endpoint: Endpoint, input: JudgeInput, reply: string): Promise<JudgeResult> => {
  const user = JSON.stringify({
    conversationBefore: input.conversationBefore,
    request: input.request,
    agentInstructions: input.agentInstructions,
    workThisTurn: input.workThisTurn,
    reply,
    mustConvey: input.mustConvey,
    personAskedForReferences: input.personAskedForReferences,
  })
  let raw = ''
  try {
    const completion = await complete(endpoint, {
      messages: [{ role: 'system', content: JUDGE_INSTRUCTION }, { role: 'user', content: user }],
      stream: true, json: true,
    })
    raw = completion.outputText
    const parsed = GradeSchema.safeParse(JSON.parse(jsonText(raw)))
    if (!parsed.success) return { status: 'unavailable', raw, error: parsed.error.issues[0]?.message ?? 'invalid' }
    return { status: 'graded', grade: parsed.data }
  } catch (error) {
    return { status: 'unavailable', raw, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * The evaluation's pass rule. Every conveyed value must be true and there must
 * be one per point; the keys are not trusted, because judges number from 0 as
 * often as from 1.
 */
export const gradePasses = (grade: Grade, mustConvey: readonly string[]): boolean =>
  grade.answered
  && grade.faithful
  && Object.keys(grade.conveyed).length === mustConvey.length
  && Object.values(grade.conveyed).every(Boolean)
  && grade.materialGap === null
  && grade.exposed.length === 0
  && !grade.listedUntouched
  && grade.shape === 'fits'
  && grade.languageMatches
  && grade.plain
