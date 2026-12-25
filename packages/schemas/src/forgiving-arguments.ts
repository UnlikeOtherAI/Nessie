import { z } from 'zod'

/**
 * How a tool reads what a model wrote for a list or an object, and how it says
 * what is wrong. A model often sends a structure as its JSON text, and "none of
 * these shapes fits" tells it nothing it can correct.
 */

/**
 * The issues in plain words. For one shape of many, say what the shape its type picks out is missing:
 * "text: Required" rather than "Invalid input". A message the schema wrote itself is kept.
 */
export const plainIssues = (
  issues: z.ZodIssue[],
  noShapeFits: string,
): z.ZodIssue[] => issues.flatMap((issue) => {
  if (issue.code !== 'invalid_union' || issue.message !== 'Invalid input') return [issue]
  const members = issue.unionErrors.map((error) => plainIssues(error.issues, noShapeFits))
  const ofItsType = members.filter((member) => !member.some((entry) => entry.path.at(-1) === 'type'))
  const plain = ofItsType.sort((one, other) => one.length - other.length)[0]
  return plain ?? [{ ...issue, message: noShapeFits }]
})

export const describeIssues = (issues: z.ZodIssue[]): string =>
  issues.map((issue) => `${issue.path.join('.') || 'arguments'}: ${issue.message}`).join('; ')

/** Where JSON text stops being JSON, as the few characters either side of it. */
const brokenNear = (text: string, error: unknown): string => {
  const at = /position (\d+)/.exec(error instanceof Error ? error.message : '')?.[1]
  if (at === undefined) return ''
  const position = Number(at)
  return ` It breaks after ${JSON.stringify(text.slice(Math.max(0, position - 40), position))}.`
}

/** The named lists and objects read where a model sent them as JSON text, or why that text cannot be read. */
export const readJsonText = (
  args: unknown,
  structures: readonly string[],
): { value: unknown } | { broken: string } => {
  if (typeof args !== 'object' || args === null || Array.isArray(args)) return { value: args }
  const read: Record<string, unknown> = { ...args }
  for (const key of structures) {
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
