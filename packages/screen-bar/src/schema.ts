import { SCREEN_BAR_ICONS } from './icons'

export const SCREEN_BAR_SCHEMA_PATH = 'screen-bar.json'
const text = { type: 'string' } as const
const identifier = { type: 'string', minLength: 1 } as const
const bool = { type: 'boolean' } as const
const nullableText = { type: ['string', 'null'] } as const
const icon = { enum: [...Object.keys(SCREEN_BAR_ICONS), null] }
const object = (properties: Record<string, unknown>) => ({
  type: 'object', properties, required: Object.keys(properties), additionalProperties: false,
})
const entry = { oneOf: [
  object({ kind: { const: 'item' }, id: identifier, label: text, icon,
    checked: { type: ['boolean', 'null'] }, checkbox: bool, disabled: bool,
    detail: nullableText, href: nullableText, external: bool }),
  object({ kind: { const: 'separator' }, id: identifier }),
  object({ kind: { const: 'note' }, id: identifier, label: text }),
] }
const base = {
  id: identifier, label: text, accessibilityLabel: nullableText, icon,
  priority: { type: 'number' }, collapse: { enum: ['auto', 'never'] },
  primary: bool, disabled: bool, selected: bool, tone: { enum: ['danger', null] },
  badge: { type: ['integer', 'null'], minimum: 0 },
}
const item = { oneOf: [
  object({ ...base, kind: { const: 'button' }, submit: bool }),
  object({ ...base, kind: { const: 'link' }, href: text, external: bool }),
  object({ ...base, kind: { const: 'menu' }, entries: { type: 'array', items: entry, uniqueItems: true } }),
  object({ ...base, kind: { const: 'toggle' }, checked: bool }),
  object({ ...base, kind: { const: 'account' }, icon: { const: null } }),
  object({ ...base, kind: { const: 'focus' }, checked: bool, icon: { const: null } }),
] }

/** ID uniqueness by property is additionally enforced by the parser. */
export const screenBarJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: SCREEN_BAR_SCHEMA_PATH,
  ...object({
    title: text, subtitle: nullableText,
    leading: { oneOf: [{ type: 'null' }, object({ kind: { enum: ['back', 'team'] }, label: text })] },
    items: { type: 'array', items: item, uniqueItems: true,
      contains: { type: 'object', properties: { primary: { const: true } }, required: ['primary'] },
      minContains: 0, maxContains: 1,
      $comment: 'Item ids are unique within a bar; entry ids are unique within a menu. The parser enforces this.' },
  }),
} as const

export const screenBarMessageJsonSchema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'screen-bar-message.json',
  ...object({ type: { const: 'nessie:screen-bar' }, contentGeneration: identifier,
    layerKey: { oneOf: [identifier, { type: 'null' }] },
    bar: { oneOf: [{ $ref: SCREEN_BAR_SCHEMA_PATH }, { type: 'null' }] },
  }),
  if: { properties: { layerKey: { type: 'null' } } },
  then: { properties: { bar: { type: 'null' } } },
} as const
