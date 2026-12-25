import { z } from 'zod'

import { describeIssues, plainIssues, readJsonText } from './forgiving-arguments.js'

/**
 * What a model's arguments are forgiven when it writes blocks, so a slip costs
 * a line in the answer rather than the whole email written again: a list or
 * an object sent as its JSON text is read, and a setting the place does not
 * have is left out and named. Anything else is refused, in words that say
 * what is missing.
 */

const NO_BLOCK_FITS = 'not a block that goes here: its type is missing, unknown, or one this place does not hold'

export const newsletterIssuesOf = (error: z.ZodError): string =>
  describeIssues(plainIssues(error.issues, NO_BLOCK_FITS))

const STRUCTURES = ['blocks', 'block', 'style', 'into'] as const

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
  const read = readJsonText(args, STRUCTURES)
  if ('broken' in read) return { ok: false, reason: read.broken }
  let current = read.value
  const dropped: string[] = []
  for (let pass = 0; pass < PASSES; pass += 1) {
    const parsed = schema.safeParse(current)
    if (parsed.success) {
      leftOut.push(...dropped)
      return { ok: true, data: parsed.data as z.infer<Schema> }
    }
    const issues = plainIssues(parsed.error.issues, NO_BLOCK_FITS)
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
