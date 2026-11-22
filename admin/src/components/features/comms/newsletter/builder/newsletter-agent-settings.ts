import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_EMAIL_LIMITS,
  type NewsletterBlock,
  type NewsletterBlockType,
} from '@nessie/schemas'

import { BLOCK_SETTINGS, CHOICES, freshItem, type Setting } from './block-settings'

/**
 * What the current-page agent may read and change of a block, from the same
 * declared settings the builder's fields are made of (`block-settings.ts`):
 * it reads only what the canvas shows, never a link, a description or a
 * picture, and it may change any setting but a picture, which stays with the
 * picker. One JSON schema covers every kind's changes; the contract decides
 * which belong to which kind when the change is applied.
 */

type Schema = Record<string, unknown>

/** The most a Text block's markup may be, as the agent writes it. */
const MARKUP_CHARACTERS = 12_000
const COLOUR = '^#[0-9a-fA-F]{6}$'

const schemaOf = (setting: Setting): Schema | null => {
  switch (setting.kind) {
    case 'text': case 'lines': return { type: 'string', maxLength: setting.max }
    case 'link': return { type: 'string', maxLength: NEWSLETTER_EMAIL_LIMITS.urlCharacters }
    case 'richtext': case 'picture': return null
    // An optional setting changed to null goes back to being nobody's choice.
    case 'choice': return { enum: [...CHOICES[setting.list], ...(setting.optional ? [null] : [])] }
    case 'colour': return setting.automatic ? { type: ['string', 'null'], pattern: COLOUR } : { type: 'string', pattern: COLOUR }
    case 'number': return { type: 'integer', minimum: setting.min, maximum: setting.max }
    case 'yesno': return { type: 'boolean' }
    case 'pair': return { type: ['object', 'null'], additionalProperties: false, properties: propertiesOf(setting.item) }
    case 'list': return {
      type: 'array', maxItems: setting.max,
      items: { type: 'object', additionalProperties: false, properties: propertiesOf(setting.item) },
    }
  }
}

const propertiesOf = (settings: readonly Setting[]): Record<string, Schema> =>
  Object.fromEntries(settings.flatMap((setting) => {
    const schema = schemaOf(setting)
    return schema ? [[setting.key, schema]] : []
  }))

const same = (one: unknown, other: unknown) => JSON.stringify(one) === JSON.stringify(other)

/** Two kinds' schemas for one setting name, as one: lists and enums joined, the larger limit kept. */
const merge = (one: Schema, other: Schema): Schema => {
  if (same(one, other)) return one
  if (Array.isArray(one.enum) && Array.isArray(other.enum)) return { enum: [...new Set([...one.enum, ...other.enum])] }
  if (same(one.type, other.type) && typeof one.maxLength === 'number' && typeof other.maxLength === 'number') {
    return { ...one, maxLength: Math.max(one.maxLength, other.maxLength) }
  }
  if (same(one.type, other.type) && one.properties && other.properties) {
    return { ...one, properties: mergeProperties(one.properties as Record<string, Schema>,
      other.properties as Record<string, Schema>) }
  }
  if (one.type === 'array' && other.type === 'array') {
    return { ...one, items: merge(one.items as Schema, other.items as Schema),
      maxItems: Math.max(Number(one.maxItems), Number(other.maxItems)) }
  }
  const choices = [...(Array.isArray(one.anyOf) ? one.anyOf as Schema[] : [one]), other]
  return { anyOf: choices.filter((choice, index) => choices.findIndex((entry) => same(entry, choice)) === index) }
}

const mergeProperties = (one: Record<string, Schema>, other: Record<string, Schema>): Record<string, Schema> =>
  Object.fromEntries([...new Set([...Object.keys(one), ...Object.keys(other)])].flatMap((key) => {
    const left = one[key]
    const right = other[key]
    const joined = left && right ? merge(left, right) : left ?? right
    return joined ? [[key, joined]] : []
  }))

/** Every setting any block has, as the agent writes a change to it. */
export const newsletterChangeProperties = (): Record<string, Schema> => ({
  ...NEWSLETTER_BLOCK_TYPES.map((type) => propertiesOf(BLOCK_SETTINGS[type]))
    .reduce<Record<string, Schema>>((all, next) => mergeProperties(all, next), {}),
  markup: { type: 'string', maxLength: MARKUP_CHARACTERS },
})

/** The settings of a kind the agent may change, by the names it writes them under. */
export const editableSettings = (type: NewsletterBlockType): string[] => BLOCK_SETTINGS[type].flatMap((setting) =>
  (setting.kind === 'picture' ? [] : setting.kind === 'richtext' ? ['markup'] : [setting.key]))

/** What of one stored value the canvas shows: in a list, each item's shown words. */
const shownValue = (setting: Setting, value: unknown): unknown => {
  if ((setting.kind === 'list' || setting.kind === 'pair') && value && typeof value === 'object') {
    const keep = setting.item.filter((item) => item.shown && item.kind !== 'picture').map((item) => item.key)
    const pick = (entry: unknown) => Object.fromEntries(Object.entries(entry as Record<string, unknown>)
      .filter(([key]) => keep.includes(key)))
    return Array.isArray(value) ? value.map(pick) : pick(value)
  }
  return value
}

/** The settings of a block the canvas shows, as the agent may read them; a Text block's words are its markup. */
export const shownSettings = (block: NewsletterBlock): Record<string, unknown> => {
  const props = block.props as Record<string, unknown>
  return Object.fromEntries(BLOCK_SETTINGS[block.type].flatMap((setting) =>
    (setting.shown && setting.kind !== 'richtext' && setting.kind !== 'picture' && props[setting.key] !== undefined
      ? [[setting.key, shownValue(setting, props[setting.key])]] : [])))
}

/**
 * The props a change writes. A list item keeps what the agent cannot see —
 * its picture, its link, its description — by its place in the list; an item
 * past the end starts as a new one does.
 */
export const changedProps = (block: NewsletterBlock, changes: Record<string, unknown>): Record<string, unknown> => {
  const props = block.props as Record<string, unknown>
  return Object.fromEntries(Object.entries(changes).map(([key, value]) => {
    const setting = BLOCK_SETTINGS[block.type].find((entry) => entry.key === key)
    if (setting?.kind !== 'list' || !Array.isArray(value)) return [key, value]
    const before = Array.isArray(props[key]) ? props[key] as Array<Record<string, unknown>> : []
    return [key, value.map((item, index) => ({
      ...freshItem(setting.item), ...(before[index] ?? {}), ...(item as Record<string, unknown>),
    }))]
  }))
}
