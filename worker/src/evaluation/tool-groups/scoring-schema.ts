import { isDeepStrictEqual } from 'node:util'
import type { ToolGroupScore } from './scoring-types.js'

const annotations = new Set(['description', 'title', 'default', 'examples', '$schema', '$id', '$comment'])
const supported = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'const',
  'minItems', 'maxItems', 'minLength', 'maxLength', 'minimum', 'maximum', 'anyOf', 'oneOf', 'allOf', 'not'])
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const matchesType = (value: unknown, type: unknown): boolean => {
  if (Array.isArray(type)) return type.some(item => matchesType(value, item))
  if (type === 'object') return object(value)
  if (type === 'array') return Array.isArray(value)
  if (type === 'integer') return typeof value === 'number' && Number.isInteger(value)
  if (type === 'number') return typeof value === 'number' && Number.isFinite(value)
  if (type === 'null') return value === null
  return typeof value === type
}

/** Unsupported validation keywords cannot earn a schema pass. No coercion/defaulting is performed. */
const scoreSchema = (schema: unknown, value: unknown, evidenceRef: string, root: boolean): ToolGroupScore => {
  const errors: string[] = []
  const unknown: string[] = []
  const visit = (node: unknown, input: unknown, path: string) => {
    if (node === true) return
    if (node === false) { errors.push(`${path}:false_schema`); return }
    if (!object(node)) { unknown.push(`${path}:missing_schema`); return }
    for (const key of Object.keys(node)) {
      if (!supported.has(key) && !annotations.has(key)) unknown.push(`${path}:unsupported_${key}`)
    }
    if ('type' in node && !matchesType(input, node['type'])) errors.push(`${path}:type`)
    if ('const' in node && !isDeepStrictEqual(node['const'], input)) errors.push(`${path}:const`)
    if (Array.isArray(node['enum']) && !node['enum'].some(item => isDeepStrictEqual(item, input))) {
      errors.push(`${path}:enum`)
    }
    if (object(input)) {
      const properties = object(node['properties']) ? node['properties'] : {}
      if (Array.isArray(node['required'])) for (const key of node['required']) {
        if (typeof key === 'string' && !Object.hasOwn(input, key)) errors.push(`${path}.${key}:required`)
      }
      for (const [key, item] of Object.entries(input)) {
        if (Object.hasOwn(properties, key)) visit(properties[key], item, `${path}.${key}`)
        else if (node['additionalProperties'] === false) errors.push(`${path}.${key}:additional_property`)
        else if (object(node['additionalProperties'])) visit(node['additionalProperties'], item, `${path}.${key}`)
      }
    }
    if (Array.isArray(input)) {
      if (typeof node['minItems'] === 'number' && input.length < node['minItems']) errors.push(`${path}:minItems`)
      if (typeof node['maxItems'] === 'number' && input.length > node['maxItems']) errors.push(`${path}:maxItems`)
      if ('items' in node) input.forEach((item, index) => visit(node['items'], item, `${path}[${index}]`))
    }
    if (typeof input === 'string') {
      const length = [...input].length
      if (typeof node['minLength'] === 'number' && length < node['minLength']) errors.push(`${path}:minLength`)
      if (typeof node['maxLength'] === 'number' && length > node['maxLength']) errors.push(`${path}:maxLength`)
    }
    if (typeof input === 'number') {
      if (typeof node['minimum'] === 'number' && input < node['minimum']) errors.push(`${path}:minimum`)
      if (typeof node['maximum'] === 'number' && input > node['maximum']) errors.push(`${path}:maximum`)
    }
    for (const keyword of ['anyOf', 'oneOf', 'allOf'] as const) {
      if (!Array.isArray(node[keyword])) continue
      const branches = node[keyword].map(branch => scoreSchema(branch, input, evidenceRef, false))
      const passes = branches.filter(branch => branch.status === 'pass').length
      const uncertain = branches.some(branch => branch.status === 'needs_review')
      if (keyword === 'allOf' && branches.some(branch => branch.status === 'fail')) errors.push(`${path}:allOf`)
      else if (keyword === 'anyOf' && !passes && !uncertain) errors.push(`${path}:anyOf`)
      else if (keyword === 'oneOf' && (passes > 1 || (!passes && !uncertain))) errors.push(`${path}:oneOf`)
      if (uncertain && (keyword !== 'anyOf' || !passes)) unknown.push(`${path}:${keyword}_unproven`)
    }
    if ('not' in node) {
      const inverse = scoreSchema(node['not'], input, evidenceRef, false)
      if (inverse.status === 'pass') errors.push(`${path}:not`)
      if (inverse.status === 'needs_review') unknown.push(`${path}:not_unproven`)
    }
  }
  // Protocol sentinels are incomplete captures, not legitimate object arguments.
  if (root && !object(value)) errors.push('$:arguments_not_object')
  else if (root && object(value) && (Object.hasOwn(value, '_raw') || Object.hasOwn(value, '_empty'))) {
    errors.push('$:incomplete_argument_capture')
  }
  visit(schema, value, '$')
  return { status: errors.length ? 'fail' : unknown.length ? 'needs_review' : 'pass',
    codes: [...errors, ...unknown], evidenceRefs: [evidenceRef] }
}

export const scoreToolGroupSchemaArguments = (schema: unknown, value: unknown, evidenceRef: string): ToolGroupScore =>
  scoreSchema(schema, value, evidenceRef, true)
