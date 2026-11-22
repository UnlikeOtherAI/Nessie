import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { z } from 'zod'

import {
  NEWSLETTER_BLOCK_TYPES,
  NEWSLETTER_STOCK_INDUSTRIES,
  NEWSLETTER_STOCK_SLOT_IDS,
  NewsletterBlockSchema,
  newNewsletterBlock,
  type NewsletterBlockType,
} from '@nessie/schemas'

import { BLOCK_CATALOGUE, BLOCK_GROUPS, blocksIn } from '../src/components/features/comms/newsletter/builder/block-catalogue'
import {
  BLOCK_SETTINGS, CHOICES, NUMBER_CHOICES, settingKeys, type Setting,
} from '../src/components/features/comms/newsletter/builder/block-settings'
import { emailStylesheet } from '../src/components/features/comms/newsletter/builder/canvas-css'
import {
  changedProps, newsletterChangeProperties, shownSettings,
} from '../src/components/features/comms/newsletter/builder/newsletter-agent-settings'
import { settleProps } from '../src/components/features/comms/newsletter/builder/settings-fields'

const LOCALES = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const placeholders = {
  answer: 'Answer', button: 'Button', caption: 'Caption', heading: 'Heading', label: 'Label', month: 'May',
  name: 'Name', question: 'Question?', role: 'Role', text: 'Text',
}
const HELD = new Set(['id', 'blocks', 'left', 'middle', 'middleRight', 'right'])

/** A kind's own settings in the stored contract, found by walking its block schema. */
const contractShape = (type: NewsletterBlockType): Record<string, z.ZodTypeAny> => {
  const search = (schema: z.ZodTypeAny): Record<string, z.ZodTypeAny> | null => {
    if (schema instanceof z.ZodObject) {
      const shape = schema.shape as Record<string, z.ZodTypeAny>
      const literal = shape.type
      return literal instanceof z.ZodLiteral && literal.value === type && shape.props instanceof z.ZodObject
        ? shape.props.shape as Record<string, z.ZodTypeAny> : null
    }
    const options: z.ZodTypeAny[] = schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion
      ? [...schema.options] : schema instanceof z.ZodLazy ? [schema.schema] : []
    for (const option of options) {
      const found = search(option)
      if (found) return found
    }
    return null
  }
  const found = search(NewsletterBlockSchema)
  assert.ok(found, `The contract has no ${type}`)
  return found
}

const unwrap = (schema: z.ZodTypeAny): z.ZodTypeAny =>
  (schema instanceof z.ZodOptional || schema instanceof z.ZodDefault || schema instanceof z.ZodNullable
    ? unwrap(schema._def.innerType as z.ZodTypeAny) : schema)

/** Each declared setting is the contract's own: the same list to choose from, the same limit, the same items. */
const checkAgainst = (label: string, settings: readonly Setting[], shape: Record<string, z.ZodTypeAny>) => {
  const declared = new Set(settingKeys(settings))
  for (const key of Object.keys(shape).filter((key) => !HELD.has(key))) {
    assert.ok(declared.has(key), `${label}: the contract's ${key} has no setting`)
  }
  for (const setting of settings) {
    if (setting.kind === 'picture') continue
    const inner = shape[setting.key]
    assert.ok(inner, `${label}: ${setting.key} is not in the contract`)
    const schema = unwrap(inner)
    if (setting.kind === 'choice' && !NUMBER_CHOICES.has(setting.list)) {
      assert.ok(schema instanceof z.ZodEnum, `${label}.${setting.key} is a choice`)
      assert.deepEqual([...CHOICES[setting.list]], [...schema.options], `${label}.${setting.key} offers the contract's list`)
    }
    if ((setting.kind === 'text' || setting.kind === 'lines') && schema instanceof z.ZodString) {
      assert.equal(setting.max, schema.maxLength, `${label}.${setting.key} keeps the contract's limit`)
    }
    if (setting.kind === 'list') {
      assert.ok(schema instanceof z.ZodArray, `${label}.${setting.key} is a list`)
      assert.equal(setting.max, schema._def.maxLength?.value, `${label}.${setting.key} keeps the contract's length`)
      const item = unwrap(schema.element as z.ZodTypeAny)
      assert.ok(item instanceof z.ZodObject)
      checkAgainst(`${label}.${setting.key}`, setting.item, item.shape as Record<string, z.ZodTypeAny>)
    }
    if (setting.kind === 'pair') {
      assert.ok(schema instanceof z.ZodObject)
      checkAgainst(`${label}.${setting.key}`, setting.item, schema.shape as Record<string, z.ZodTypeAny>)
    }
  }
}

test('every one of the 31 kinds is listed once, in a group, and every setting is the contract\'s own', () => {
  assert.equal(NEWSLETTER_BLOCK_TYPES.length, 31)
  assert.deepEqual(BLOCK_GROUPS.flatMap(blocksIn).sort(), [...NEWSLETTER_BLOCK_TYPES].sort())
  for (const type of NEWSLETTER_BLOCK_TYPES) {
    assert.ok(BLOCK_CATALOGUE[type].icon)
    checkAgainst(type, BLOCK_SETTINGS[type], contractShape(type))
    assert.ok(NewsletterBlockSchema.safeParse(newNewsletterBlock(type, placeholders)).success, `A fresh ${type}`)
  }
})

test('every block, setting, choice and stock picture has words in all seven languages', () => {
  const labels = new Set<string>(['item'])
  const lists = new Set<keyof typeof CHOICES>()
  const visit = (settings: readonly Setting[]) => settings.forEach((setting) => {
    labels.add(setting.label)
    if (setting.kind === 'choice') lists.add(setting.list)
    if (setting.kind === 'list' || setting.kind === 'pair') visit(setting.item)
  })
  NEWSLETTER_BLOCK_TYPES.forEach((type) => visit(BLOCK_SETTINGS[type]))
  lists.add('buttonShape')
  for (const locale of LOCALES) {
    const catalog = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${locale}/commsNewsletter.json`,
      import.meta.url), 'utf8')) as { builder: Record<string, Record<string, unknown>> }
    const { builder } = catalog
    const words = (group: string) => builder[group] as Record<string, unknown>
    for (const type of NEWSLETTER_BLOCK_TYPES) {
      const entry = words('blocks')[BLOCK_CATALOGUE[type].key] as { help?: string; name?: string } | undefined
      assert.ok(entry?.name && entry.help, `${locale}: ${type} has a name and a help line`)
    }
    for (const group of BLOCK_GROUPS) assert.ok(words('categories')[group], `${locale}: group ${group}`)
    for (const label of labels) assert.ok(words('fields')[label], `${locale}: field ${label}`)
    for (const list of lists) {
      if (list === 'network' || NUMBER_CHOICES.has(list)) continue
      for (const value of CHOICES[list]) {
        assert.ok((words('choices')[list] as Record<string, string> | undefined)?.[String(value)],
          `${locale}: choice ${list}.${value}`)
      }
    }
    for (const key of Object.keys(placeholders)) assert.ok(words('placeholders')[key], `${locale}: placeholder ${key}`)
    const pictures = words('pictures') as { industries: Record<string, string>; slots: Record<string, string> }
    for (const industry of NEWSLETTER_STOCK_INDUSTRIES) assert.ok(pictures.industries[industry], `${locale}: ${industry}`)
    for (const slot of NEWSLETTER_STOCK_SLOT_IDS) assert.ok(pictures.slots[slot], `${locale}: ${slot}`)
  }
})

test('the agent\'s one change schema fits the page-tool limit and covers every kind\'s settings', () => {
  const schema = JSON.stringify(newsletterChangeProperties())
  assert.ok(new TextEncoder().encode(schema).length < 7_000, `${schema.length} bytes`)
  for (const key of ['level', 'links', 'items', 'plans', 'stars', 'perRow', 'cellBackground', 'markup']) {
    assert.ok(schema.includes(`"${key}"`), key)
  }
  assert.equal(schema.includes('"pictureId"'), false)
  assert.equal(schema.includes('"stockId"'), false)
})

test('the agent reads what the canvas shows and a list change keeps each item\'s pictures and links', () => {
  const hero = newNewsletterBlock('Hero', placeholders)
  assert.equal(hero.type, 'Hero')
  if (hero.type !== 'Hero') return
  hero.props.buttonUrl = 'https://example.invalid/PRIVATE'
  hero.props.stockId = 'travel/hero-1'
  const shown = shownSettings(hero)
  assert.equal(shown.heading, 'Heading')
  assert.equal(JSON.stringify(shown).includes('PRIVATE'), false)
  assert.equal('stockId' in shown || 'alt' in shown, false)
  const products = newNewsletterBlock('Products', placeholders)
  if (products.type !== 'Products') return
  products.props.items[0] = { ...products.props.items[0]!, buttonUrl: 'https://shop.invalid/a', stockId: 'food/item-1' }
  const changed = changedProps(products, { items: [{ name: 'Renamed' }, { name: 'Second' }, { name: 'Third' }] })
  const items = changed.items as Array<Record<string, unknown>>
  assert.equal(items[0]!.buttonUrl, 'https://shop.invalid/a')
  assert.equal(items[0]!.stockId, 'food/item-1')
  assert.equal(items[0]!.name, 'Renamed')
  assert.equal(items[2]!.pictureId, null)
  assert.ok(NewsletterBlockSchema.safeParse({ ...products, props: { ...products.props, ...changed } }).success)
})

test('a table header row has both its words or none, and the canvas takes the email\'s own phone rules', () => {
  const settings = BLOCK_SETTINGS.Table
  assert.deepEqual(settleProps(settings, { header: { label: 'Item' } }).header, { label: 'Item', value: '' })
  assert.equal(settleProps(settings, { header: { label: ' ', value: '' } }).header, undefined)
  const css = emailStylesheet()
  assert.ok(css.includes('@media (max-width:'))
  assert.ok(css.includes('.nl-display'))
})
