import assert from 'node:assert/strict'
import test from 'node:test'

import { FIRST_PARTY_TOOL_EFFECT_META_KEY } from '@nessie/schemas'
import { ZodArray, ZodEffects, ZodObject, ZodOptional, type ZodTypeAny } from 'zod'

import { XERO_TOOL_DESCRIPTORS } from '../src/index.js'
import {
  BillAttachInputSchema,
  BillDraftCreateInputSchema,
  BillDraftUpdateInputSchema,
  BillGetInputSchema,
  BillsListInputSchema,
  ContactCreateInputSchema,
  ContactsSearchInputSchema,
  EmptyInputSchema,
  ListArchivedInputSchema,
} from '../src/xero-inputs.js'

const READ_TOOLS = ['organisation_get', 'accounts_list', 'tax_rates_list', 'contacts_search', 'bills_list', 'bill_get']
const DRAFT_TOOLS = ['contact_create', 'bill_draft_create', 'bill_draft_update', 'bill_attach']

test('the manifest is exactly the ten tools, each classed read or draft', () => {
  assert.deepEqual(XERO_TOOL_DESCRIPTORS.map((tool) => tool.name).sort(), [...READ_TOOLS, ...DRAFT_TOOLS].sort())
  for (const tool of XERO_TOOL_DESCRIPTORS) {
    const effect = tool._meta[FIRST_PARTY_TOOL_EFFECT_META_KEY]
    if (READ_TOOLS.includes(tool.name)) {
      assert.equal(effect, 'read', tool.name)
      assert.equal(tool.annotations.readOnlyHint, true, tool.name)
    } else {
      assert.equal(effect, 'draft', tool.name)
      // An explicit false, so a class change also changes what a grant pinned.
      assert.equal(tool.annotations.readOnlyHint, false, tool.name)
      // A bill tool tells the model its result is a draft nobody approved or paid.
      if (tool.name.startsWith('bill_')) assert.match(tool.description, /DRAFT/, tool.name)
    }
    assert.ok(tool.title.length > 0 && tool.description.length > 40, tool.name)
  }
})

const SCHEMAS: Record<string, ZodTypeAny> = {
  organisation_get: EmptyInputSchema,
  accounts_list: ListArchivedInputSchema,
  tax_rates_list: ListArchivedInputSchema,
  contacts_search: ContactsSearchInputSchema,
  bills_list: BillsListInputSchema,
  bill_get: BillGetInputSchema,
  contact_create: ContactCreateInputSchema,
  bill_draft_create: BillDraftCreateInputSchema,
  bill_draft_update: BillDraftUpdateInputSchema,
  bill_attach: BillAttachInputSchema,
}

/** The object shape under refinements and optionals, or null for a leaf. */
const objectOf = (schema: ZodTypeAny): ZodObject<Record<string, ZodTypeAny>> | null => {
  if (schema instanceof ZodObject) return schema as ZodObject<Record<string, ZodTypeAny>>
  if (schema instanceof ZodEffects) return objectOf(schema.innerType())
  if (schema instanceof ZodOptional) return objectOf(schema.unwrap())
  return null
}

const arrayItemOf = (schema: ZodTypeAny): ZodTypeAny | null => {
  const inner: ZodTypeAny = schema instanceof ZodOptional ? schema.unwrap() : schema
  return inner instanceof ZodArray ? inner.element as ZodTypeAny : null
}

type JsonSchema = { properties?: Record<string, JsonSchema>; items?: JsonSchema; required?: string[] }

/** The JSON Schema the model is shown says exactly what the strict schema accepts, at every level. */
const assertSameShape = (path: string, json: JsonSchema, zod: ZodTypeAny): void => {
  const object = objectOf(zod)
  if (!object) return
  const zodKeys = Object.keys(object.shape).sort()
  assert.deepEqual(Object.keys(json.properties ?? {}).sort(), zodKeys, path)
  assert.equal((json as { additionalProperties?: unknown }).additionalProperties, false, path)
  for (const key of zodKeys) {
    const child = object.shape[key] as ZodTypeAny
    const childJson = json.properties?.[key] ?? {}
    const item = arrayItemOf(child)
    if (item && childJson.items) assertSameShape(`${path}.${key}[]`, childJson.items, item)
    else assertSameShape(`${path}.${key}`, childJson, child)
    const required = (json.required ?? []).includes(key)
    assert.equal(required, !child.isOptional(), `${path}.${key} required`)
  }
}

test('each tool shows the model the shape its strict input schema enforces', () => {
  for (const tool of XERO_TOOL_DESCRIPTORS) {
    const schema = SCHEMAS[tool.name]
    assert.ok(schema, tool.name)
    assert.equal(tool.inputSchema.type, 'object', tool.name)
    assertSameShape(tool.name, tool.inputSchema as JsonSchema, schema)
  }
})

const FORBIDDEN_FIELD = /status|^type$|payment|paid|approv|authori|void|delete|email.*send|bank/i

const fieldNames = (json: JsonSchema): string[] => [
  ...Object.keys(json.properties ?? {}),
  ...Object.values(json.properties ?? {}).flatMap(fieldNames),
  ...(json.items ? fieldNames(json.items) : []),
]

test('no draft tool takes a status, type, payment or approval field anywhere', () => {
  for (const tool of XERO_TOOL_DESCRIPTORS.filter((candidate) => DRAFT_TOOLS.includes(candidate.name))) {
    const offending = fieldNames(tool.inputSchema as JsonSchema).filter((name) => FORBIDDEN_FIELD.test(name))
    assert.deepEqual(offending, [], tool.name)
  }
})
