import {
  NEWSLETTER_ALIGNS,
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_EMAIL_LIMITS,
  newsletterRichTextAlign,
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
 *
 * A list's items are read with a handle each (`item`), which a change echoes
 * to keep that item — with its picture, link and the rest the agent does not
 * read — wherever it now stands; an entry without one is a new item. Pairing
 * by position put one product's picture under the next one's name once an
 * item was removed or moved.
 */

type Schema = Record<string, unknown>

/** The most a Text block's markup may be, as the agent writes it. */
const MARKUP_CHARACTERS = 12_000
const COLOUR = '^#[0-9a-fA-F]{6}$'
/** A list item's handle: its place in the list as last read, from 1. */
const ITEM = { type: 'string', pattern: '^[1-9][0-9]{0,2}$' }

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
      items: { type: 'object', additionalProperties: false, properties: { item: ITEM, ...propertiesOf(setting.item) } },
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

/** The settings of a kind the agent may change, by the names it writes them under; rich text is its markup and its alignment. */
export const editableSettings = (type: NewsletterBlockType): string[] => BLOCK_SETTINGS[type].flatMap((setting) =>
  (setting.kind === 'picture' ? [] : setting.kind === 'richtext' ? ['markup', 'align'] : [setting.key]))

/** What of one stored value the canvas shows: in a list, each item's handle and shown words. */
const shownValue = (setting: Setting, value: unknown): unknown => {
  if ((setting.kind === 'list' || setting.kind === 'pair') && value && typeof value === 'object') {
    const keep = setting.item.filter((item) => item.shown && item.kind !== 'picture').map((item) => item.key)
    const pick = (entry: unknown) => Object.fromEntries(Object.entries(entry as Record<string, unknown>)
      .filter(([key]) => keep.includes(key)))
    return Array.isArray(value) ? value.map((entry, index) => ({ item: String(index + 1), ...pick(entry) })) : pick(value)
  }
  return value
}

/**
 * The settings of a block the canvas shows, as the agent may read them. A
 * list is always read, by its items' handles, even one whose words the canvas
 * does not show (a gallery's pictures), so its items can be kept, moved or
 * left out. A Text block's words are its markup, and its alignment is read
 * where all its paragraphs share one.
 */
export const shownSettings = (block: NewsletterBlock): Record<string, unknown> => {
  const props = block.props as Record<string, unknown>
  const settings = Object.fromEntries(BLOCK_SETTINGS[block.type].flatMap((setting) =>
    ((setting.shown || setting.kind === 'list') && setting.kind !== 'richtext' && setting.kind !== 'picture'
      && props[setting.key] !== undefined ? [[setting.key, shownValue(setting, props[setting.key])]] : [])))
  if (block.type !== 'Text') return settings
  const align = newsletterRichTextAlign(block.props.html)
  return { ...settings, ...(align ? { align } : {}) }
}

/** A Text block's alignment as a change sets it, or null for one that is not left, centred or right. */
export const textAlignOf = (value: unknown): (typeof NEWSLETTER_ALIGNS)[number] | null =>
  (NEWSLETTER_ALIGNS as readonly unknown[]).includes(value) ? value as (typeof NEWSLETTER_ALIGNS)[number] : null

/**
 * The props a change writes, or null when a list entry names an item handle
 * the block's list does not have, or names one twice. An entry with a handle
 * keeps that item's picture, link and description, wherever it now stands;
 * one without is a new item.
 */
export const changedProps = (
  block: NewsletterBlock, changes: Record<string, unknown>,
): Record<string, unknown> | null => {
  const props = block.props as Record<string, unknown>
  const written: Array<[string, unknown]> = []
  for (const [key, value] of Object.entries(changes)) {
    const setting = BLOCK_SETTINGS[block.type].find((entry) => entry.key === key)
    if (setting?.kind !== 'list' || !Array.isArray(value)) { written.push([key, value]); continue }
    const before = Array.isArray(props[key]) ? props[key] as Array<Record<string, unknown>> : []
    const kept = new Set<string>()
    const items: Array<Record<string, unknown>> = []
    for (const entry of value as Array<Record<string, unknown>>) {
      const { item, ...words } = entry
      if (item === undefined) { items.push({ ...freshItem(setting.item), ...words }); continue }
      const original = before[Number(item) - 1]
      if (typeof item !== 'string' || !original || kept.has(item)) return null
      kept.add(item)
      items.push({ ...original, ...words })
    }
    written.push([key, items])
  }
  return Object.fromEntries(written)
}
