import { z } from 'zod'

/**
 * What a model's arguments are forgiven when it writes blocks, so a slip costs
 * a line in the answer rather than the whole email written again: a list or
 * an object sent as its JSON text is read, and a setting the place does not
 * have is left out and named. Anything else is refused, in words that say
 * what is missing.
 */

/**
 * A block is one of many shapes, and "none of them fits" tells a model nothing: say what the shape its type
 * picks out is missing instead, "text: Required" rather than "Invalid input".
 */
const plainIssues = (issues: z.ZodIssue[]): z.ZodIssue[] => issues.flatMap((issue) => {
  if (issue.code !== 'invalid_union') return [issue]
  const members = issue.unionErrors.map((error) => plainIssues(error.issues))
  const ofItsType = members.filter((member) => !member.some((entry) => entry.path.at(-1) === 'type'))
  const plain = ofItsType.sort((one, other) => one.length - other.length)[0]
  return plain ?? [{
    ...issue, message: 'not a block that goes here: its type is missing, unknown, or one this place does not hold',
  }]
})

export const newsletterIssuesOf = (error: z.ZodError): string =>
  plainIssues(error.issues).map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ')

const STRUCTURES = ['blocks', 'block', 'style', 'into'] as const

/** Where JSON text stops being JSON, as the few characters either side of it. */
const brokenNear = (text: string, error: unknown): string => {
  const at = /position (\d+)/.exec(error instanceof Error ? error.message : '')?.[1]
  if (at === undefined) return ''
  const position = Number(at)
  return ` It breaks after ${JSON.stringify(text.slice(Math.max(0, position - 40), position))}.`
}

/** A call's lists and objects read where a model sent them as JSON text, or why that text cannot be read. */
const readJsonText = (args: unknown): { value: unknown } | { broken: string } => {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { value: args }
  const read: Record<string, unknown> = { ...args }
  for (const key of STRUCTURES) {
    const value = read[key]
    if (typeof value !== 'string' || !/^\s*[[{]/.test(value)) continue
    try {
      read[key] = JSON.parse(value)
    } catch (error) {
      return { broken: `${key}: sent as text that is not valid JSON; send the list or object itself.${brokenNear(value, error)}` }
    }
  }
  return { value: read }
}

type Unknown = z.ZodIssue & { code: 'unrecognized_keys' }

/** The arguments without the keys the check did not know. */
const without = (value: unknown, issues: readonly Unknown[]): unknown => {
  const copy = structuredClone(value)
  for (const issue of issues) {
    let at: unknown = copy
    for (const step of issue.path) at = (at as Record<string | number, unknown> | undefined)?.[step]
    if (typeof at !== 'object' || at === null) continue
    for (const key of issue.keys) delete (at as Record<string, unknown>)[key]
  }
  return copy
}

const PASSES = 4

/**
 * Arguments that write blocks, checked: `leftOut` gains each setting that was
 * dropped, as "align at blocks.2". Throws nothing; a refusal is its reason.
 */
export const checkWrittenBlocks = <Schema extends z.ZodTypeAny>(
  schema: Schema,
  args: unknown,
  leftOut: string[],
): { ok: true; data: z.infer<Schema> } | { ok: false; reason: string } => {
  const read = readJsonText(args)
  if ('broken' in read) return { ok: false, reason: read.broken }
  let current = read.value
  const dropped: string[] = []
  for (let pass = 0; pass < PASSES; pass += 1) {
    const parsed = schema.safeParse(current)
    if (parsed.success) {
      leftOut.push(...dropped)
      return { ok: true, data: parsed.data as z.infer<Schema> }
    }
    const issues = plainIssues(parsed.error.issues)
    const unknown = issues.filter((issue): issue is Unknown => issue.code === 'unrecognized_keys')
    if (unknown.length === 0 || unknown.length !== issues.length) {
      const also = dropped.length > 0 ? `; not settings there: ${dropped.join('; ')}` : ''
      return { ok: false, reason: `${newsletterIssuesOf(parsed.error)}${also}` }
    }
    dropped.push(...unknown.map((issue) => `${issue.keys.join(', ')} at ${issue.path.join('.') || 'the call itself'}`))
    current = without(current, unknown)
  }
  return { ok: false, reason: `these are not settings there: ${dropped.join('; ')}` }
}
