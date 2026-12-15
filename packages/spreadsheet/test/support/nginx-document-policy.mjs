// Test-only reader for this repository's Nginx document policies. It resolves
// set/map/auth_request_set composition at the selected header owner; it is not
// an Nginx runtime substitute. The HTTP frame-policy harness checks that layer.
import assert from 'node:assert/strict'

function tokenize(source) {
  const tokens = []
  let cursor = 0
  while (cursor < source.length) {
    if (/\s/.test(source[cursor])) { cursor++; continue }
    if (source[cursor] === '#') {
      while (cursor < source.length && source[cursor] !== '\n') cursor++
      continue
    }
    if ('{};'.includes(source[cursor])) { tokens.push(source[cursor++]); continue }
    let value = ''
    let quote = null
    while (cursor < source.length) {
      const character = source[cursor]
      if (!quote && (/[\s{};#]/.test(character))) break
      cursor++
      if (character === '\\') {
        assert.ok(cursor < source.length, 'Unterminated Nginx escape')
        const escaped = source[cursor++]
        value += ({ n: '\n', r: '\r', t: '\t' })[escaped]
          ?? ('\\\'" ;{}#'.includes(escaped) ? escaped : `\\${escaped}`)
      } else if (character === quote) {
        quote = null
      } else if (!quote && (character === '"' || character === "'")) {
        quote = character
      } else {
        value += character
      }
    }
    assert.equal(quote, null, 'Unterminated Nginx quote')
    tokens.push({ value })
  }
  return tokens
}

export function parseNginx(source) {
  const tokens = tokenize(source)
  let cursor = 0
  function block(nested) {
    const children = []
    while (cursor < tokens.length) {
      if (tokens[cursor] === '}') {
        assert.ok(nested, 'Unexpected Nginx closing brace')
        cursor++
        return children
      }
      const words = []
      while (typeof tokens[cursor] === 'object') words.push(tokens[cursor++].value)
      assert.ok(words.length, 'Missing Nginx directive name')
      const terminator = tokens[cursor++]
      assert.ok(terminator === ';' || terminator === '{', 'Unterminated Nginx directive')
      children.push({
        name: words[0], args: words.slice(1),
        ...(terminator === '{' ? { children: block(true) } : {}),
      })
    }
    assert.ok(!nested, 'Unterminated Nginx block')
    return children
  }
  return { children: block(false) }
}

export const nginxDirectives = (block, name) => block.children.filter((node) => node.name === name)
  .map((node) => node.args)

function definitions(block) {
  const values = new Map()
  for (const node of block.children.filter((entry) => ['set', 'auth_request_set'].includes(entry.name))) {
    assert.equal(node.args.length, 2, 'Unsupported Nginx variable definition')
    const [name, value] = node.args
    assert.match(name, /^\$[\w]+$/)
    assert.ok(!values.has(name.slice(1)), `Duplicate Nginx variable ${name}`)
    values.set(name.slice(1), value)
  }
  return values
}

function variables(configuration, server, location, inputs) {
  const values = new Map([...definitions(server), ...definitions(location)])
  const maps = new Map()
  for (const node of configuration.children.filter((entry) => entry.name === 'map')) {
    assert.equal(node.args.length, 2, 'Unsupported Nginx map')
    assert.match(node.args[1], /^\$[\w]+$/)
    const name = node.args[1].slice(1)
    assert.ok(!maps.has(name) && !values.has(name), `Duplicate Nginx variable $${name}`)
    const entries = new Map()
    let regex = false
    for (const entry of node.children ?? []) {
      assert.ok(!entry.children && entry.args.length === 1, 'Unsupported Nginx map entry')
      regex ||= entry.name.startsWith('~')
      assert.ok(!entries.has(entry.name), 'Duplicate Nginx map entry')
      entries.set(entry.name, entry.args[0])
    }
    assert.ok(entries.has('default'), 'Nginx map needs an explicit default')
    maps.set(name, { input: node.args[0], entries, regex })
  }
  const active = new Set()
  function expand(value) {
    return value.replace(/\$(?:\{(\w+)\}|(\w+))/g, (_, braced, plain) => resolve(braced ?? plain))
  }
  function resolve(name) {
    assert.ok(!active.has(name), `Cyclic Nginx variable $${name}`)
    active.add(name)
    try {
      if (values.has(name)) return expand(values.get(name))
      if (maps.has(name)) {
        const map = maps.get(name)
        // A regex map may serve other locations (the asset encodings); a
        // document policy that reads one needs an explicit reader extension.
        assert.ok(!map.regex, 'Regex maps require an explicit test reader extension')
        return expand(map.entries.get(expand(map.input)) ?? map.entries.get('default'))
      }
      assert.ok(Object.hasOwn(inputs, name), `Unknown Nginx variable $${name}`)
      // Runtime values are data, never another expansion expression.
      assert.equal(typeof inputs[name], 'string')
      return inputs[name]
    } finally {
      active.delete(name)
    }
  }
  return expand
}

export function readNginxDocumentPolicy(source, locationArgs, inputs = {}) {
  const configuration = parseNginx(source)
  const servers = configuration.children.filter((node) => node.name === 'server')
  assert.equal(servers.length, 1, 'Expected one admin Nginx server')
  const server = servers[0]
  const locations = server.children.filter((node) => node.name === 'location'
    && JSON.stringify(node.args) === JSON.stringify(locationArgs))
  assert.equal(locations.length, 1, `Missing or ambiguous Nginx location ${locationArgs.join(' ')}`)
  const location = locations[0]
  assert.ok(!server.children.some((node) => node.children && node.name !== 'location'),
    'Unsupported conditional server policy')
  assert.ok(!location.children.some((node) => node.children), 'Unsupported nested location policy')
  assert.ok(![server, location].some((block) => nginxDirectives(block, 'include').length),
    'Included policy needs an explicit test reader extension')
  const expand = variables(configuration, server, location, inputs)
  // Any location add_header replaces the complete inherited header collection.
  const owned = nginxDirectives(location, 'add_header')
  const headers = new Map()
  for (const args of owned.length ? owned : nginxDirectives(server, 'add_header')) {
    assert.ok(args.length === 2 || (args.length === 3 && args[2] === 'always'), 'Unsupported Nginx header')
    const name = args[0].toLowerCase()
    assert.ok(!headers.has(name), `Duplicate Nginx header ${name}`)
    headers.set(name, { value: expand(args[1]), always: args[2] === 'always' })
  }
  const csp = headers.get('content-security-policy')
  assert.ok(csp, 'Selected Nginx location has no enforcing Content-Security-Policy header')
  const directives = new Map()
  for (const part of csp.value.split(';').map((value) => value.trim()).filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/)
    assert.ok(!directives.has(name), `Duplicate CSP directive ${name}`)
    directives.set(name, sources)
  }
  return { headers, directives, location, server }
}
