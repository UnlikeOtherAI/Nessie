import { AgentTodoTemplateProposalInputSchema } from '@nessie/schemas'

import { AgentStoreError } from '../errors.js'

/**
 * The text shape of the items that are not prose (docs/plans/2026-10-05-
 * agent-store/03-architecture.md → "Text shapes"). Every item is one string,
 * so one editor, one diff and one scanner serve every kind:
 *
 * ```text
 * checklist                      schedule                listing
 * # <name>                       # <name>                # <name>
 * <description, optional>        <instruction>           <role>
 *
 * ## <step title>                                        <summary>
 * <step instructions>
 *                                                        <description>
 * ## <step title>
 * …
 * ```
 *
 * Pure, and exact both ways for what the formatter writes:
 * `formatX(parseX(text)) === text` for every `text` a formatter produced.
 *
 * - Line breaks are normalised first: CRLF and a lone CR are LF.
 * - A name and a step title are one line: a line break inside one becomes a
 *   space, and the ends are trimmed. Neither may be empty.
 * - A description, an instruction and a step's instructions are blocks:
 *   leading blank lines and trailing whitespace are dropped, everything else
 *   is kept as written. A step's instructions may be empty.
 * - A line inside a block that reads as a step heading (`## …`) is escaped
 *   with one backslash (`\## …`), and a line already escaped (`\## …`, `\\## …`)
 *   gains one more, so every block survives the round trip whatever it holds.
 *   The parser takes exactly one backslash back off.
 * - A step heading is a line that starts `## ` with nothing before it; `###`
 *   and `##x` are ordinary text.
 *
 * The parsers are strict about structure: a text that does not reduce to a
 * name and at least one titled step (a checklist), or a name and an
 * instruction (a schedule), is `null` — refused on `PATCH` with
 * `AGENT_STORE_ITEM_SHAPE`. A checklist must also fit what the checklist
 * writer accepts (`AgentTodoTemplateProposalInputSchema`), so an edit an
 * installer could never apply is refused on the publisher's side. Blank lines
 * around the whole text are tolerated.
 */

export type ChecklistItemStep = { title: string; instructions: string }

export type ChecklistItemValue = {
  name: string
  /** Null when the checklist has none. */
  description: string | null
  steps: ChecklistItemStep[]
}

export type ScheduleItemValue = { name: string; prompt: string }

export type ListingItemValue = {
  name: string
  role: string
  summary: string
  description: string
  changeNote?: string | null
  declarations?: string | null
}

const STEP_HEADING = /^## /
/** A line a parser would read as a step heading, or as an escaped one. */
const HEADING_LIKE = /^\\*## /
const ESCAPED_HEADING = /^\\+## /

const toLf = (text: string): string => text.replace(/\r\n?/g, '\n')

const isBlank = (line: string): boolean => line.trim() === ''

const oneLine = (text: string): string => toLf(text).replace(/\s*\n\s*/g, ' ').trim()

const block = (text: string): string => {
  const lines = toLf(text).split('\n')
  let start = 0
  while (start < lines.length && isBlank(lines[start] ?? '')) start += 1
  return lines.slice(start).join('\n').trimEnd()
}

const escapeBlock = (text: string): string =>
  text.split('\n').map((line) => (HEADING_LIKE.test(line) ? `\\${line}` : line)).join('\n')

const unescapeBlock = (lines: readonly string[]): string =>
  block(lines.map((line) => (ESCAPED_HEADING.test(line) ? line.slice(1) : line)).join('\n'))

/** The text's lines without blank lines around the whole of it. */
const textLines = (text: string): string[] => {
  const lines = toLf(text).split('\n')
  let start = 0
  let end = lines.length
  while (start < end && isBlank(lines[start] ?? '')) start += 1
  while (end > start && isBlank(lines[end - 1] ?? '')) end -= 1
  return lines.slice(start, end)
}

/** `# <name>` → the name, or null when the line is not a heading with a name. */
const headingName = (line: string | undefined): string | null => {
  if (line === undefined || !line.startsWith('# ')) return null
  const name = line.slice(2).trim()
  return name === '' ? null : name
}

const shapeError = (kind: string): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_ITEM_SHAPE', `This ${kind} has no shape the Agent Store can carry.`)

const fitsChecklistWriter = (value: ChecklistItemValue): boolean =>
  value.name !== ''
  && value.steps.length > 0
  && value.steps.every((step) => step.title !== '')
  && AgentTodoTemplateProposalInputSchema.safeParse({
    name: value.name,
    ...(value.description === null ? {} : { description: value.description }),
    steps: value.steps.map((step) => ({ instructions: step.instructions, title: step.title })),
  }).success

const normaliseChecklist = (value: ChecklistItemValue): ChecklistItemValue => {
  const description = value.description === null ? '' : block(value.description)
  return {
    description: description === '' ? null : description,
    name: oneLine(value.name),
    steps: value.steps.map((step) => ({ instructions: block(step.instructions), title: oneLine(step.title) })),
  }
}

/**
 * Throws `AGENT_STORE_ITEM_SHAPE` for a checklist with no name, no step, an
 * untitled step, or one past the checklist writer's limits.
 */
export const formatChecklistItemText = (value: ChecklistItemValue): string => {
  const checklist = normaliseChecklist(value)
  if (!fitsChecklistWriter(checklist)) throw shapeError('checklist')
  const lines = [`# ${checklist.name}`]
  if (checklist.description !== null) lines.push(escapeBlock(checklist.description))
  for (const step of checklist.steps) {
    lines.push('', `## ${step.title}`)
    if (step.instructions !== '') lines.push(escapeBlock(step.instructions))
  }
  return lines.join('\n')
}

export const parseChecklistItemText = (text: string): ChecklistItemValue | null => {
  const lines = textLines(text)
  const name = headingName(lines[0])
  if (name === null) return null
  const headings = lines.flatMap((line, index) => (index > 0 && STEP_HEADING.test(line) ? [index] : []))
  const first = headings[0]
  if (first === undefined) return null
  const description = unescapeBlock(lines.slice(1, first))
  const steps = headings.map((at, position) => ({
    instructions: unescapeBlock(lines.slice(at + 1, headings[position + 1] ?? lines.length)),
    title: (lines[at] ?? '').slice(3).trim(),
  }))
  const value: ChecklistItemValue = { description: description === '' ? null : description, name, steps }
  return fitsChecklistWriter(value) ? value : null
}

/** Throws `AGENT_STORE_ITEM_SHAPE` for a schedule with no name or no instruction. */
export const formatScheduleItemText = (value: ScheduleItemValue): string => {
  const name = oneLine(value.name)
  const prompt = block(value.prompt)
  if (name === '' || prompt === '') throw shapeError('schedule')
  return `# ${name}\n${prompt}`
}

export const parseScheduleItemText = (text: string): ScheduleItemValue | null => {
  const lines = textLines(text)
  const name = headingName(lines[0])
  if (name === null) return null
  const prompt = block(lines.slice(1).join('\n'))
  return prompt === '' ? null : { name, prompt }
}

/**
 * The listing's own words as one checked text. Never parsed: the listing item
 * is regenerated from the form's fields whenever they change, never edited as
 * text. A field left empty is left out rather than drawn as a blank paragraph.
 */
export const formatListingItemText = (value: ListingItemValue): string => {
  const name = oneLine(value.name)
  if (name === '') throw shapeError('listing')
  const role = oneLine(value.role)
  const heading = role === '' ? `# ${name}` : `# ${name}\n${role}`
  return [
    heading, oneLine(value.summary), block(value.description),
    block(value.changeNote ?? ''), block(value.declarations ?? ''),
  ]
    .filter((part) => part !== '').join('\n\n')
}

/** Public labels only come from the text whose digest the checks cover. */
export const preparedItemTitle = (kind: string, text: string): string => {
  if (kind === 'identity') return 'AGENTS.md'
  if (kind === 'working_rules') return 'personality.md'
  return text.split(/\r?\n/u).find((line) => line.trim() !== '')
    ?.replace(/^#+\s*/u, '').trim().slice(0, 200) || 'Published item'
}
