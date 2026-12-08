import { z } from 'zod'

import {
  INTERNAL_EVENT_NAME_PATTERN,
  INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON,
  type InternalEventDefinition,
} from './internal-event-definition.js'
import { internalEventConfigArm } from './internal-events.js'
import { listUndescribedFields } from './schema-prose.js'
import { TOOL_CATEGORY_IDS } from './tool-categories.js'

/**
 * The rules every catalogue entry follows (docs/standards/internal-events.md →
 * "How to add an event"). `src/__tests__/internal-events.test.ts` holds every
 * shipped entry, and the fixtures, to an empty list, so a new entry that
 * breaks one fails the build rather than a fire.
 */

/** A summary string longer than this is text, not metadata. */
export const INTERNAL_EVENT_SUMMARY_TEXT_LIMIT = 200

const peel = (schema: z.ZodTypeAny): z.ZodTypeAny => {
  let current = schema
  for (;;) {
    if (current instanceof z.ZodOptional || current instanceof z.ZodNullable) current = current.unwrap()
    else if (current instanceof z.ZodDefault) current = current.removeDefault()
    else if (current instanceof z.ZodEffects) current = current.innerType()
    else return current
  }
}

/** Every summary field that could carry free text: a long or unbounded string, or an untyped record. */
const summaryTextPaths = (schema: z.ZodTypeAny, path: string): string[] => {
  const inner = peel(schema)
  if (inner instanceof z.ZodObject) {
    return Object.entries(inner.shape as Record<string, z.ZodTypeAny>)
      .flatMap(([key, field]) => summaryTextPaths(field, path ? `${path}.${key}` : key))
  }
  if (inner instanceof z.ZodArray) return summaryTextPaths(inner.element, `${path}[]`)
  if (inner instanceof z.ZodString) {
    if (inner.isUUID || inner.isDatetime) return []
    const max = inner.maxLength
    return max === null || max > INTERNAL_EVENT_SUMMARY_TEXT_LIMIT ? [path] : []
  }
  if (inner instanceof z.ZodRecord || inner instanceof z.ZodUnknown || inner instanceof z.ZodAny) return [path]
  return []
}

const requiredUuidField = (config: z.ZodRawShape, key: string): boolean => {
  const field = config[key]
  if (!field || field.isOptional() || field.isNullable()) return false
  const inner = peel(field)
  return inner instanceof z.ZodString && inner.isUUID
}

/** Why one entry breaks the catalogue's rules, one sentence each; empty when it follows them. */
export const internalEventRuleViolations = (entry: InternalEventDefinition): string[] => {
  const violations: string[] = []
  const say = (sentence: string) => violations.push(`${entry.name}: ${sentence}`)
  if (!INTERNAL_EVENT_NAME_PATTERN.test(entry.name)) say('the name is not <area>.<noun_verb>')
  if (entry.labelKey !== `internalEvents.${entry.name}.label`) say('labelKey is not internalEvents.<name>.label')
  if (entry.descriptionKey !== `internalEvents.${entry.name}.description`) {
    say('descriptionKey is not internalEvents.<name>.description')
  }
  if (!entry.description.trim()) say('it has no English description for the agent tools')
  if (!entry.purpose.trim()) say('it has no purpose')
  if (!entry.subjectNoun.trim()) say('it has no subject noun')
  if ('event' in entry.config) say('its config declares `event`, which the union adds')
  for (const path of listUndescribedFields(internalEventConfigArm(entry))) say(`config field ${path} has no description`)
  if (entry.trust === 'untrusted' && !entry.toolCategories) say('an untrusted event names the tool categories its wake may hold')
  for (const category of Object.keys(entry.toolCategories ?? {})) {
    if (!(TOOL_CATEGORY_IDS as readonly string[]).includes(category)) say(`tool category ${category} does not exist`)
  }
  if (entry.scope && !requiredUuidField(entry.config, entry.scope.configKey)) {
    say(`the scope key ${entry.scope.configKey} is not a required id field of its config`)
  }
  for (const path of summaryTextPaths(entry.summarySchema, '')) {
    if (!entry.summaryTextFields?.[path]?.trim()) say(`summary field ${path || '(root)'} is text, not metadata`)
  }
  for (const [reason, sentence] of Object.entries(entry.skipReasons)) {
    if (!sentence.trim()) say(`skip reason ${reason} has no sentence`)
  }
  if (Object.hasOwn(entry.skipReasons, INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON)) {
    say(`skip reason ${INTERNAL_EVENT_WAKE_LIMIT_SKIP_REASON} is the engine's own, not an event's`)
  }
  violations.push(...wakeLimitViolations(entry).map((sentence) => `${entry.name}: ${sentence}`))
  return violations
}

/**
 * Only an untrusted event limits its subjects' wakes, because only there can an
 * outsider make it fire again and again; a trusted event's wakes are the
 * agent's own work, which no count holds back. A limit is whole wakes, an
 * hour's no more than a day's, on an event with a subject to count by.
 */
const wakeLimitViolations = (entry: InternalEventDefinition): string[] => {
  const limits = entry.subjectWakeLimits
  if (!limits) {
    return entry.trust === 'untrusted' ? ['an untrusted event declares subjectWakeLimits'] : []
  }
  if (entry.trust === 'trusted') return ['a trusted event declares no subjectWakeLimits']
  const violations: string[] = []
  if (entry.threads !== 'per_subject') violations.push('subjectWakeLimits needs a thread per subject to count by')
  for (const [key, value] of Object.entries(limits)) {
    if (!Number.isInteger(value) || value < 1) violations.push(`subjectWakeLimits.${key} is not a whole number above 0`)
  }
  if (limits.perHour > limits.perDay) violations.push('subjectWakeLimits.perHour is more than perDay')
  return violations
}

/** The rules across entries: names and purposes are each one entry's own. */
export const internalEventCatalogueViolations = (entries: readonly InternalEventDefinition[]): string[] => {
  const repeated = (values: readonly string[]) => values.filter((value, index) => values.indexOf(value) !== index)
  return [
    ...entries.flatMap(internalEventRuleViolations),
    ...repeated(entries.map((entry) => entry.name)).map((name) => `${name}: two entries have this name`),
    ...repeated(entries.map((entry) => entry.purpose)).map((purpose) => `${purpose}: two entries share this purpose`),
  ]
}
