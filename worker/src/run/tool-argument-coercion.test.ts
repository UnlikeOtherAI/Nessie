import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  coerceJsonEncodedToolArguments, coerceToolArgumentsToSchema, requireDeclaredArguments,
} from './tool-argument-coercion.js'
import { ToolArgumentsError } from './tool-util.js'

describe('coerceJsonEncodedToolArguments scalars', () => {
  it('coerces "true" to true for agent_deepwater_access_set', () => {
    const out = coerceJsonEncodedToolArguments('agent_deepwater_access_set', {
      agentId: 'a',
      teamId: 't',
      enabled: 'true',
    })
    assert.equal(out.enabled, true)
  })

  it('coerces "false" to false for agent_tool_access_set', () => {
    const out = coerceJsonEncodedToolArguments('agent_tool_access_set', {
      agentId: 'a',
      teamId: 't',
      enabled: 'false',
    })
    assert.equal(out.enabled, false)
  })

  it('leaves a non-boolean string untouched', () => {
    const out = coerceJsonEncodedToolArguments('agent_tool_access_set', {
      agentId: 'a',
      teamId: 't',
      enabled: 'yes',
    })
    assert.equal(out.enabled, 'yes')
  })

  it('coerces a numeric string for an integer parameter', () => {
    const out = coerceJsonEncodedToolArguments('task_set_processors', { limit: '5' })
    assert.equal(out.limit, 5)
  })

  it('parses a JSON-encoded arguments string', () => {
    const out = coerceJsonEncodedToolArguments(
      'agent_deepwater_access_set',
      '{"agentId":"a","teamId":"t","enabled":"true"}',
    )
    assert.equal(out.agentId, 'a')
    assert.equal(out.enabled, true)
  })
})

describe('coerceToolArgumentsToSchema', () => {
  const schema = {
    properties: {
      arguments: { type: 'object' },
      count: { type: 'integer' },
      flag: { type: 'boolean' },
      tags: { items: { type: 'object' }, type: 'array' },
    },
    type: 'object',
  }

  it('applies the builtin rule to any schema, including a JSON-string object', () => {
    const out = coerceToolArgumentsToSchema(schema, {
      arguments: '{"url":"https://example.com"}',
      count: '3',
      flag: 'true',
    })
    assert.deepEqual(out, { arguments: { url: 'https://example.com' }, count: 3, flag: true })
  })

  it('shapes only scalars when asked, leaving JSON strings as they arrived', () => {
    const out = coerceToolArgumentsToSchema(schema, {
      arguments: '{"url":"https://example.com"}',
      count: '3',
      tags: ['{"a":1}'],
    }, { scalarsOnly: true })
    assert.deepEqual(out, { arguments: '{"url":"https://example.com"}', count: 3, tags: ['{"a":1}'] })
  })

  it('returns the arguments by identity when the schema declares no properties', () => {
    const args = { count: '3' }
    assert.equal(coerceToolArgumentsToSchema({ type: 'object' }, args), args)
    assert.equal(coerceToolArgumentsToSchema(undefined, args), args)
  })
})

describe('nested declared objects', () => {
  it('coerces scalars inside declared nested objects, including JSON-encoded objects', () => {
    const schema = { type: 'object', properties: {
      options: { type: 'object', properties: { count: { type: 'number' } } },
    } }
    for (const options of [{ count: '20' }, '{"count":"20"}']) {
      assert.deepEqual(coerceToolArgumentsToSchema(schema, { options }), { options: { count: 20 } })
    }
  })
})

describe('nullable and union schema parameters', () => {
  const schema = {
    type: 'object',
    properties: {
      cursor: { type: ['string', 'null'] },
      label: { type: 'string' },
      limit: { type: ['integer', 'null'] },
      note: { anyOf: [{ type: 'string' }, { type: 'null' }] },
      ambiguous: { anyOf: [{ enum: ['001', '002'] }, { type: 'integer' }] },
      nested: { anyOf: [{ type: 'object', properties: { count: { type: 'integer' } } }, { type: 'null' }] },
      rows: { oneOf: [{ type: 'array', items: { type: 'object' } }, { type: 'null' }] },
    },
  }

  it('preserves valid string values "None" and "null" on nullable strings while coercing non-string nullables', () => {
    assert.deepEqual(
      coerceToolArgumentsToSchema(schema, { cursor: 'None', label: 'None', limit: '2', note: 'null' }),
      { cursor: 'None', label: 'None', limit: 2, note: 'null' },
    )
    assert.deepEqual(
      coerceToolArgumentsToSchema(schema, { cursor: null, limit: 'None', nested: 'null', rows: 'None' }),
      { cursor: null, limit: null, nested: null, rows: null },
    )
  })

  it('preserves ambiguous unions and recursively coerces unambiguous nullable nested objects and arrays', () => {
    assert.deepEqual(
      coerceToolArgumentsToSchema(schema, {
        ambiguous: '001',
        nested: '{"count":"4"}',
        rows: ['{"id":1}'],
      }),
      { ambiguous: '001', nested: { count: 4 }, rows: [{ id: 1 }] },
    )
  })

  it('does not convert stringified null in scalarsOnly mode', () => {
    assert.deepEqual(
      coerceToolArgumentsToSchema(schema, { limit: 'None', nested: '{"count":"4"}' }, { scalarsOnly: true }),
      { limit: 'None', nested: '{"count":"4"}' },
    )
  })
})

describe('requireDeclaredArguments', () => {
  it('names the missing field, the guessed one and the names the tool takes', () => {
    assert.throws(
      () => requireDeclaredArguments('kb_document_compose', { spaceId: 's', title: 'Zadání', content: '# Zadání' }),
      (error: unknown) => error instanceof ToolArgumentsError
        && error.message.startsWith('Missing: markdown. Not a field of kb_document_compose: content. It takes: spaceId, ')
        && !error.message.includes('Zadání'),
    )
  })

  it('lets a complete call and an unknown extra field through', () => {
    requireDeclaredArguments('kb_document_compose', { spaceId: 's', title: 't', markdown: '', tone: 'brief' })
  })
})
