import { createHash } from 'node:crypto'
import { Buffer } from 'node:buffer'

import { k08Fixture, makeFixtureOracle, MAX_READ_REPEATS } from './k08-evidence-fixture.mjs'
import { isMemoryTool, packedAnnotations, readAnnotations, syntheticId } from './k08-evidence-payloads.mjs'

const digest = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

// A returned length belongs to one token. The tokenizer verifies each token's actual bytes.
function measuredPayload(id, text, annotations, tokenize) {
  const lengths = tokenize(text)
  if (!Array.isArray(lengths)) throw new Error('No tokenizer offsets')
  const ranges = []
  let from = 0
  let nextAnnotation = 0
  for (const [index, length] of lengths.entries()) {
    if (!Number.isSafeInteger(length) || length <= 0) throw new Error('Invalid offset')
    const to = from + length
    while (annotations[nextAnnotation]?.to <= from) nextAnnotation++
    const candidate = annotations[nextAnnotation]
    const owner = candidate?.from < to ? candidate : undefined
    // The frozen fixture uses one owner per token. Ambiguous joins are missing, not guessed.
    if (owner && annotations[nextAnnotation + 1]?.from < to) throw new Error('Ambiguous token owner')
    const previous = ranges.at(-1)
    if (previous && (owner ? previous.placement === owner.placement : previous.overhead)) previous.end++
    else ranges.push({ start: index, end: index + 1, ...(owner
      ? { span: owner.span, placement: owner.placement } : { overhead: true }) })
    from = to
  }
  if (from !== Buffer.byteLength(text, 'utf8')) throw new Error('Incomplete offsets')
  return { id, tokenCount: lengths.length, ranges }
}

const missing = (history, reason) => ({ history, query: 'route', status: 'missing', reason })

const threadLabel = /^\[(?:in )?#[a-f0-9]{6}(?: [A-Za-z]{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2})?\] /u

export function hasK08Query(body, history, fixture = k08Fixture) {
  const query = fixture.cases[history]?.query
  return typeof query === 'string' && Array.isArray(body?.messages) && body.messages.some(message =>
    (message?.role === 'user' || message?.role === 'system') && typeof message.content === 'string'
    && message.content.replace(threadLabel, '') === query)
}

/** Wrap the dedicated synthetic journey's exact OpenAI chat request boundary. No raw text is returned. */
export function createK08EvidenceCapture({ model, tokenizer, tokenize, ids, fixture = k08Fixture }) {
  const { cases, sources, independentExact } = fixture
  if (!model || !tokenizer || typeof tokenize !== 'function' || Object.keys(ids).length !== Object.keys(sources).length) {
    throw new Error('Invalid synthetic capture setup')
  }
  const byId = new Map()
  for (const [span, text] of Object.entries(sources)) {
    if (typeof ids[span] !== 'string' || !syntheticId.test(ids[span]) || byId.has(ids[span])) {
      throw new Error('Each frozen source needs a unique synthetic fixture UUID')
    }
    byId.set(ids[span], { span, text })
  }
  const turns = new Map()
  const started = new Set()
  const oracle = makeFixtureOracle(fixture, tokenizer)

  function start(history) {
    if (!Object.hasOwn(cases, history) || started.has(history)) throw new Error('Invalid or duplicate synthetic case')
    started.add(history)
    const packed = []
    const reads = []
    const originalPacked = new Set()
    const seen = new Set()
    const repeats = new Map()
    const deliveries = []
    let verifiedQualifier = false
    const calls = new Map()
    const delivered = new Map()
    const counts = { memory_search: 0, memory_read: 0 }
    let accepted = 0
    let packedEstimate = 0
    let invalid
    let finished = false

    function placement(channel, span, tool) {
      if (tool === 'memory_read' && span === independentExact && cases[history].answerable && !verifiedQualifier) {
        verifiedQualifier = true
        if (seen.has(span)) return `read:verify:${span}`
      }
      if (!seen.has(span)) {
        seen.add(span)
        return channel === 'packed' ? `packed:${span}` : `read:first:${span}`
      }
      const index = (repeats.get(span) ?? 0) + 1
      if (channel === 'packed' || index > MAX_READ_REPEATS) throw new Error('Placement outside frozen fixture')
      repeats.set(span, index)
      return `read:repeat:${index}:${span}`
    }

    function add(channel, payloads, content, annotations, tool) {
      payloads.push(measuredPayload(`${channel}:${payloads.length + 1}`, content,
        annotations.map(item => ({ ...item, placement: placement(channel, item.span, tool) })), tokenize))
    }

    function observe(body) {
      if (finished) throw new Error('Synthetic capture already closed')
      if (invalid) return
      if (body?.model !== model || !hasK08Query(body, history, fixture)) {
        invalid = 'Provider wire missing the frozen synthetic request or model binding'
        return
      }
      accepted++
      try {
        const requestPacked = new Set()
        const requestReads = new Set()
        for (const message of body.messages) {
          if (message?.role === 'user') {
            const annotations = packedAnnotations(message.content, byId)
            if (annotations === undefined) continue
            if (!annotations) throw new Error('Unrecognised packed payload')
            const fingerprint = digest(message.content)
            if (requestPacked.has(fingerprint)) throw new Error('Duplicate packed payload')
            requestPacked.add(fingerprint)
            if (accepted === 1) {
              originalPacked.add(fingerprint)
              packedEstimate += Math.ceil(message.content.length / 4)
              add('packed', packed, message.content, annotations)
            } else if (!originalPacked.has(fingerprint)) throw new Error('Changed packed payload')
          }
          if (message?.role === 'assistant') for (const call of message.tool_calls ?? []) {
            const name = call.function?.name
            if (typeof name !== 'string' || typeof call.id !== 'string' || !call.id) throw new Error('Unknown tool call')
            if (calls.has(call.id) && calls.get(call.id) !== name) throw new Error('Tool call identity conflict')
            calls.set(call.id, name)
          }
          if (message?.role !== 'tool') continue
          const name = calls.get(message.tool_call_id)
          if (!name) throw new Error('Tool result without its call')
          if (!isMemoryTool(name)) continue
          if (requestReads.has(message.tool_call_id)) throw new Error('Duplicate tool result in request')
          requestReads.add(message.tool_call_id)
          const annotations = readAnnotations(name, message.content, byId)
          if (accepted === 1 || !annotations) throw new Error('Unrecognised memory result')
          const fingerprint = digest(message.content)
          if (delivered.has(message.tool_call_id)) {
            if (delivered.get(message.tool_call_id) !== fingerprint) throw new Error('Changed tool result')
          } else {
            delivered.set(message.tool_call_id, fingerprint)
            counts[name]++
            add('read', reads, message.content, annotations, name)
            if (independentExact) deliveries.push({ tool: name, spans: annotations.map(item => item.span) })
          }
        }
      } catch {
        invalid = 'An unsupported memory payload, placement or token boundary was observed'
      }
    }

    function finish({ completed, providerRequests, firstPackedEstimate, memoryToolCalls }) {
      if (finished) throw new Error('Synthetic capture already closed')
      finished = true
      if (!invalid) {
        if (completed !== true) invalid = 'Journey completion receipt was not available'
        else if (accepted < 1 || providerRequests !== accepted) invalid = 'Observed requests did not match main attempts'
        else if (firstPackedEstimate !== packedEstimate) invalid = 'First packed payload did not match the worker receipt'
        else if (Object.keys(counts).some(name => memoryToolCalls?.[name] !== counts[name])
          || [...calls].some(([id, name]) => isMemoryTool(name) && !delivered.has(id))) {
          invalid = 'Observed memory tool results did not match the worker receipts'
        }
      }
      turns.set(history, invalid ? missing(history, invalid) : { history, query: 'route', status: 'complete', packed, reads,
        ...(independentExact ? { deliveries } : {}) })
    }
    return { observe, finish }
  }

  return { start, result: () => ({ oracle, capture: { oracleRevision: oracle.revision, tokenizer,
    turns: oracle.histories.map(({ id }) => turns.get(id) ?? missing(id, 'Synthetic case did not close')) } }) }
}
