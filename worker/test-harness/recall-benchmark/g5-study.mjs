import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import { packedAnnotations, thoughtHeading } from './k08-evidence-payloads.mjs'

const load = name => JSON.parse(readFileSync(new URL(`./corpus/${name}.json`, import.meta.url), 'utf8'))
const negative = load('no-answer')
const { topics } = load('matrix')
const { families } = load('singles')
const nearSources = [
  'invoicing', 'invoicing', 'invoicing', 'client-contact', 'client-contact', 'deploy', 'deploy', 'deploy',
  'weekly-report', 'weekly-report', 'weekly-report', 'oncall', 'oncall', 'oncall', 'vendor', 'vendor', 'vendor',
  'vendor', 'environment', 'environment', 'environment', 'teammate', 'teammate', 'error-code', 'ticket-id',
  'feature-flag', 'office-closure', 'office-closure', 'conference', 'german-notice',
]
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const pairAt = (style, index) => {
  const source = style === 'off' ? topics[index % topics.length].id : nearSources[index]
  const topic = topics.find(entry => entry.id === source)
  const family = families.find(entry => entry.id === source)
  const memories = topic?.entities ?? family.memories
  const target = topic ? memories[index % memories.length].key : family.q[0].relevant[0]
  const chosen = memories.find(memory => memory.key === target)
  const selected = [chosen, ...memories.filter(memory => memory.key !== target).slice(0, 2)]
  const positive = topic ? chosen.q[0][1] : family.q[0].text
  return { id: `${style}-${String(index).padStart(2, '0')}`, style, source, negative: negative[style][index],
    positive, target, memories: selected.map(({ key, text }) => ({ key, text })) }
}

export const plan = Array.from({ length: 30 }, (_, index) => ['off', 'near'].map(style => pairAt(style, index))).flat()
if (negative.off.length !== 30 || negative.near.length !== 30 || nearSources.length !== 30) {
  throw new Error('The frozen G5 inputs changed')
}
export const revision = hash(plan)

const sections = {
  thought: thoughtHeading,
  procedure: /^Procedures? that may apply:/u,
  learned: /^Learned memor(?:y|ies):/u,
  treatment: /^(?:How the person asking wants to be treated:|The person asking told you how they want to be answered\.)/u,
}
const expectedLabel = { thought: 'memory_thoughts', procedure: 'memory_procedures',
  learned: 'memory_learned', treatment: 'memory_cards' }
const optional = ['thought', 'procedure', 'learned']

export function inspectWire(body, active, role, model) {
  if (body?.model !== model || !Array.isArray(body.messages)) return { valid: false }
  const channels = { thought: 0, procedure: 0, learned: 0, treatment: 0, tool: 0, scaffolding: 0 }
  const byId = new Map(active.memories.map(({ id, text, key }) => [id, { text, span: key }]))
  const seen = new Set()
  const thoughtHeadings = new Set()
  let querySeen = false
  for (const message of body.messages) {
    const { content, role: messageRole } = message
    if (messageRole === 'tool') channels.tool++
    if (typeof content !== 'string') {
      if (messageRole === 'user' || messageRole === 'system') return { valid: false }
      continue
    }
    if ((messageRole === 'user' || messageRole === 'system')
      && content.replace(/^\[(?:in )?#[a-f0-9]{6}(?: [A-Za-z]{3} \d{4}-\d{2}-\d{2} \d{2}:\d{2})?\] /u, '') === active.query) {
      querySeen = true
      continue
    }
    // A legacy composite memory message has blank lines between each typed section.
    if (Object.values(sections).some(pattern => pattern.test(content))) {
      if (messageRole !== 'user') return { valid: false }
      for (const section of content.split('\n\n')) {
        const kind = Object.keys(sections).find(key => sections[key].test(section))
        if (!kind || !section.slice(section.indexOf(':') + 1).trim()) return { valid: false }
        channels[kind]++
        if (kind === 'thought') {
          const spans = packedAnnotations(section, byId)
          if (!spans?.length) return { valid: false }
          thoughtHeadings.add(section.slice(0, section.indexOf(':') + 1))
          for (const { span } of spans) seen.add(span)
        }
      }
    } else {
      if (/\[memory [a-f0-9-]{36}\]/u.test(content)
        || [...byId.values()].some(source => content.includes(source.text))) return { valid: false }
      if (messageRole === 'system') channels.scaffolding++
    }
  }
  if (channels.tool > 0 || (role === 'main' && !querySeen)) return { valid: false }
  return { valid: true, channels, optional: optional.some(kind => channels[kind] > 0),
    positiveEvidence: seen.has(active.target), sourceKeys: [...seen].sort(), thoughtHeadings: [...thoughtHeadings].sort() }
}

export const matchesMainLedger = (wire, ledger) =>
  wire?.valid === true && ledger !== null && typeof ledger === 'object' && !Array.isArray(ledger)
  && Object.values(ledger).every(tokens => Number.isSafeInteger(tokens) && tokens >= 0)
  && Object.entries(ledger).some(([label, tokens]) => !Object.values(expectedLabel).includes(label) && tokens > 0)
  && Object.entries(expectedLabel).every(([kind, label]) =>
    (wire.channels[kind] > 0) === (typeof ledger[label] === 'number' && ledger[label] > 0))

// Keep only the failed proof conditions. Provider bodies and prompts stay in memory.
export function missingInitialProof(capture, finish) {
  const missing = []
  if (finish.completed !== true) missing.push('completed-scoped-run')
  if (capture.unmatched !== 0) missing.push('unattributed-request')
  for (const [name, packet] of [['first-request', capture.firstAny], ['first-main', capture.firstMain]]) {
    if (!packet) {
      missing.push(name + '.absent')
      continue
    }
    if (!packet.accepted) missing.push(name + '.acceptance')
    if (packet.site.runId !== finish.runId) missing.push(name + '.run-binding')
    if (!packet.wire?.valid) missing.push(name + '.wire')
  }
  if (capture.firstMain?.wire?.valid && !matchesMainLedger(capture.firstMain.wire, finish.mainLedger)) {
    missing.push('main-ledger')
  }
  return missing
}

function binomialCdf(x, n, p) {
  let term = (1 - p) ** n
  let total = term
  for (let k = 1; k <= x; k++) {
    term *= ((n - k + 1) / k) * p / (1 - p)
    total += term
  }
  return total
}

export function upper95(x, n) {
  if (n === 0) return null
  if (x === n) return 1
  let lo = 0
  let hi = 1
  for (let step = 0; step < 64; step++) {
    const mid = (lo + hi) / 2
    if (binomialCdf(x, n, mid) > 0.05) lo = mid
    else hi = mid
  }
  return hi
}

export function summarize(rows) {
  return Object.fromEntries(['off', 'near'].map(style => {
    const cohort = plan.filter(pair => pair.style === style)
    let controlPassed = 0
    let injected = 0
    let firstWireInjected = 0
    let firstMainInjected = 0
    let abstained = 0
    let missing = 0
    let unassigned = 0
    for (const { id } of cohort) {
      const control = rows.get(`${id}-positive`)
      const negative = rows.get(`${id}-negative`)
      const paired = control?.status === 'observed' && control.firstMain.positiveEvidence
      if (paired) controlPassed++
      if (paired && negative?.status === 'observed') {
        if (negative.firstMain.optional) firstMainInjected++
        if (negative.firstAny.optional) firstWireInjected++
        if (negative.firstAny.optional || negative.firstMain.optional) injected++
        else abstained++
      } else if (negative) missing++
      else unassigned++
    }
    return [style, { assigned: cohort.length, controlPassed, injected, firstWireInjected, firstMainInjected, abstained, missing, unassigned,
      sourceFamilies: new Set(cohort.map(row => row.source)).size,
      zeroInjectionDesignUpperIfIndependent: upper95(0, cohort.length),
      observedUpperIfIndependent: missing + unassigned === 0 ? upper95(injected, cohort.length) : null,
      conservativeUpperIfIndependent: upper95(injected + missing + unassigned, cohort.length), qualified: false }]
  }))
}
