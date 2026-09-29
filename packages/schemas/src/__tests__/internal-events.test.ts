import assert from 'node:assert/strict'
import test from 'node:test'

import { z } from 'zod'

import { defineInternalEvent, INTERNAL_EVENT_PAYLOAD_MAX_BYTES } from '../internal-event-definition.js'
import { internalEventCatalogueViolations, internalEventRuleViolations } from '../internal-event-rules.js'
import {
  INTERNAL_EVENTS,
  InternalEventDeliveryPayloadSchema,
  InternalEventKickoffMetadataSchema,
  InternalEventTriggerConfigSchema,
  internalEventByName,
  internalEventByPurpose,
  internalEventDeliveryKey,
  internalEventKickoffOf,
  internalEventNames,
  internalEventPayloadFits,
  internalEventPurposes,
  internalEvents,
  isInternalEventTriggerConfig,
  registerInternalEventFixture,
  unregisterInternalEventFixture,
} from '../internal-events.js'
import { CLIENTS_CUSTOMER_MESSAGE_EVENT as CLIENTS } from '../internal-events/clients-customer-message.js'
import { FINANCE_RESEARCH_REQUESTED_EVENT as FINANCE } from '../internal-events/finance-research-requested.js'
import { SOCIAL_PAGE_COMMENT_EVENT as SOCIAL } from '../internal-events/social-page-comment.js'
import { AgentTriggerConfigInputSchema, AnyEventTriggerConfigSchema, describeAgentTriggerType } from '../trigger-configs.js'

// The catalogue (docs/standards/internal-events.md). Its first tests run on
// the catalogue as it ships — which may be empty — and only then is the
// finance fixture registered, so both halves are held: every derivation works
// with no entries, and with one registered exactly as a shipped one would be.

const REQUEST = '3f1c2a4d-5e6f-4a70-8b81-92a3b4c5d6e7'
const DELIVERY = '4a2d3b5e-6f70-4b81-9c92-a3b4c5d6e7f8'
const TRIGGER = '5b3e4c6f-7081-4c92-8da3-b4c5d6e7f809'
const INSTRUCTIONS = { instructions: { general: 'Research the question and cite every source.' } }
/** The fields an arm requires beyond its instructions, so a valid config differs only by the stray key. */
const ARM_FIELDS: Record<string, Record<string, unknown>> = {
  [CLIENTS.name]: { endpointId: REQUEST, mode: 'automatic' },
  [SOCIAL.name]: { endpointId: REQUEST },
}

test('every shipped entry follows the catalogue\'s rules, and so does the finance fixture', () => {
  assert.deepEqual(internalEventCatalogueViolations([...INTERNAL_EVENTS, FINANCE]), [])
})

test('the rules notice an entry that breaks them', () => {
  const broken = defineInternalEvent({
    ...FINANCE,
    name: 'Finance.Research',
    labelKey: 'finance.label',
    trust: 'untrusted',
    toolCategories: null,
    scope: { kind: 'comms_endpoint', configKey: 'endpointId' },
    summarySchema: z.object({ note: z.string(), requestId: z.string().uuid(), extra: z.record(z.unknown()) }),
    config: { instructions: z.object({ general: z.string() }) },
  })
  const violations = internalEventRuleViolations(broken).join('\n')
  assert.match(violations, /the name is not <area>\.<noun_verb>/)
  assert.match(violations, /labelKey is not internalEvents\.<name>\.label/)
  assert.match(violations, /an untrusted event names the tool categories its wake may hold/)
  assert.match(violations, /the scope key endpointId is not a required id field of its config/)
  assert.match(violations, /summary field note is text, not metadata/)
  assert.match(violations, /summary field extra is text, not metadata/)
  assert.doesNotMatch(violations, /summary field requestId/)
  assert.match(violations, /config field instructions has no description/)
  assert.match(violations, /config field instructions\.general has no description/)
  // A long summary string is allowed only when the entry says why.
  const excused = defineInternalEvent({
    ...FINANCE,
    summarySchema: z.object({ requestId: z.string().uuid(), note: z.string().max(1_000) }).strict(),
    summaryTextFields: { note: 'the request\'s own reference, which the finance team reads on the page' },
  })
  assert.deepEqual(internalEventRuleViolations(excused), [])
  const other = {
    ...FINANCE,
    name: 'finance.other_request',
    labelKey: 'internalEvents.finance.other_request.label',
    descriptionKey: 'internalEvents.finance.other_request.description',
  }
  assert.deepEqual(internalEventCatalogueViolations([FINANCE, other]), ['finance.research: two entries share this purpose'])
})

test('an untrusted event bounds how often one subject wakes its agent; a trusted one may', () => {
  const untrusted = { ...FINANCE, trust: 'untrusted' as const, toolCategories: { knowledge: 'safe_only' as const } }
  assert.deepEqual(internalEventRuleViolations(defineInternalEvent(untrusted)), [
    'finance.research_requested: an untrusted event declares subjectWakeLimits',
  ])
  const limited = defineInternalEvent({ ...untrusted, subjectWakeLimits: { perHour: 12, perDay: 40 } })
  assert.deepEqual(internalEventRuleViolations(limited), [])
  const trustedLimited = defineInternalEvent({ ...FINANCE, subjectWakeLimits: { perHour: 2, perDay: 3 } })
  assert.deepEqual(internalEventRuleViolations(trustedLimited), [])
  assert.equal(FINANCE.subjectWakeLimits, undefined, 'the trusted finance example needs none')
  const broken = defineInternalEvent({
    ...limited,
    threads: 'fixed',
    subjectWakeLimits: { perHour: 50, perDay: 1.5 },
    skipReasons: { ...FINANCE.skipReasons, wake_limit: 'Too many.' },
  })
  assert.deepEqual(internalEventRuleViolations(broken), [
    'finance.research_requested: skip reason wake_limit is the engine\'s own, not an event\'s',
    'finance.research_requested: subjectWakeLimits needs a thread per subject to count by',
    'finance.research_requested: subjectWakeLimits.perDay is not a whole number above 0',
    'finance.research_requested: subjectWakeLimits.perHour is more than perDay',
  ])
  const none = defineInternalEvent({ ...limited, subjectWakeLimits: { perHour: 0, perDay: 4 } })
  assert.match(internalEventRuleViolations(none).join('\n'), /subjectWakeLimits\.perHour is not a whole number above 0/)
})

test('with the catalogue as shipped, the config arm names only its own entries', () => {
  const shipped = new Set(INTERNAL_EVENTS.map((entry: { name: string }) => entry.name))
  assert.deepEqual(new Set(internalEventNames()), shipped)
  assert.equal(internalEventByName(FINANCE.name), null)
  assert.equal(InternalEventTriggerConfigSchema.safeParse({ event: FINANCE.name, ...INSTRUCTIONS }).success, false)
  // The open shape is unchanged and still what an `event` trigger without a catalogue name is.
  const open = { events: ['task.state_changed'], filter: { status: 'failed' } }
  assert.deepEqual(AnyEventTriggerConfigSchema.parse(open), open)
  assert.equal(AgentTriggerConfigInputSchema.safeParse({ type: 'event', config: open }).success, true)
  const text = describeAgentTriggerType('event').join('\n')
  assert.match(text, /^- event — Runs when a named internal event happens/)
  assert.match(text, /\n {2}- targetChannelId \(optional\): id — For an open event, the channel the run posts in\./)
  assert.match(text, /\n {2}- config: one of\n {4}- open events — Runs when one of the named platform events happens\./)
  assert.match(text, /\n {6}- events: list of text \(at least 1\) — The event names that start the agent\./)
  assert.doesNotMatch(text, /finance\.research_requested/)
})

test('a registered fixture is an entry like any shipped one', () => {
  registerInternalEventFixture(FINANCE)
  registerInternalEventFixture(FINANCE)
  assert.equal(internalEvents().filter((entry) => entry.name === FINANCE.name).length, 1, 'registering twice is once')
  assert.throws(
    () => registerInternalEventFixture({ ...FINANCE, purpose: 'finance.other' }),
    /already holds finance\.research_requested/,
  )
  assert.equal(internalEventByName(FINANCE.name), FINANCE)
  assert.equal(internalEventByPurpose('finance.research'), FINANCE)
  assert.ok(internalEventPurposes().has('finance.research'))
  for (const entry of internalEvents()) assert.ok(internalEventPurposes().has(entry.purpose), entry.name)
  assert.deepEqual(internalEventCatalogueViolations(internalEvents()), [])
})

test('the config union parses a catalogue arm strictly and refuses an unknown event', () => {
  const config = { event: FINANCE.name, ...INSTRUCTIONS }
  assert.deepEqual(InternalEventTriggerConfigSchema.parse(config), config)
  assert.deepEqual(AnyEventTriggerConfigSchema.parse(config), config)
  assert.ok(isInternalEventTriggerConfig(config))
  assert.equal(isInternalEventTriggerConfig({ events: ['x'] }), false)
  const refusedPaths = (value: unknown): string[] => {
    const parsed = InternalEventTriggerConfigSchema.safeParse(value)
    assert.equal(parsed.success, false, JSON.stringify(value))
    return parsed.error!.issues.map((issue) => `${issue.code}:${issue.path.join('.')}`)
  }
  // Every arm refuses a key it does not declare, and its own fields' shapes.
  for (const entry of internalEvents()) {
    const own = ARM_FIELDS[entry.name] ?? {}
    assert.deepEqual(refusedPaths({ event: entry.name, ...INSTRUCTIONS, ...own, surprise: true }), ['unrecognized_keys:'])
  }
  // The shipped Clients arm: its channel and mode are required, and W3A's role names are gone.
  const clients = { event: CLIENTS.name, endpointId: REQUEST, mode: 'suggest' }
  assert.deepEqual(InternalEventTriggerConfigSchema.parse(clients), clients)
  assert.deepEqual(refusedPaths({ event: CLIENTS.name }), ['invalid_type:endpointId', 'invalid_type:mode'])
  assert.deepEqual(refusedPaths({ ...clients, mode: 'auto' }), ['invalid_enum_value:mode'])
  assert.deepEqual(refusedPaths({ event: FINANCE.name }), ['invalid_type:instructions'])
  assert.deepEqual(refusedPaths({ event: FINANCE.name, instructions: { general: '  ' } }), ['too_small:instructions.general'])
  assert.deepEqual(refusedPaths({ event: 'finance.unknown_event', ...INSTRUCTIONS }), ['invalid_union_discriminator:event'])
  // The full create arm takes it, with or without a channel.
  assert.equal(AgentTriggerConfigInputSchema.safeParse({ type: 'event', config }).success, true)
})

test('the describer prints the open shape and every catalogue arm with every field', () => {
  const text = describeAgentTriggerType('event').join('\n')
  assert.match(text, /\n {4}- open events — /)
  const literal = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  for (const entry of internalEvents()) {
    assert.match(text, new RegExp(`\\n {4}- event = "${literal(entry.name)}" — ${literal(entry.description)}\\n`))
  }
  assert.match(text, /\n {6}- instructions: object — Standing instructions, shown in every wake\./)
  assert.match(text, /\n {8}- general: text — How to research a request\./)
})

test('the delivery envelope says why a skip was a skip, and only then', () => {
  const base = { event: FINANCE.name, subjectKey: REQUEST, summary: { requestId: REQUEST } }
  assert.equal(InternalEventDeliveryPayloadSchema.safeParse({ ...base, outcome: 'started', threadId: TRIGGER }).success, true)
  assert.equal(
    InternalEventDeliveryPayloadSchema.safeParse({ ...base, outcome: 'skipped', skipReason: 'request_withdrawn' }).success,
    true,
  )
  const skippedSilently = InternalEventDeliveryPayloadSchema.safeParse({ ...base, outcome: 'skipped' })
  assert.equal(skippedSilently.success, false)
  assert.deepEqual(skippedSilently.error?.issues[0]?.path, ['skipReason'])
  assert.equal(
    InternalEventDeliveryPayloadSchema.safeParse({ ...base, outcome: 'folded', skipReason: 'request_withdrawn' }).success,
    false,
  )
  // Metadata only: no field beyond the envelope's own.
  assert.equal(InternalEventDeliveryPayloadSchema.safeParse({ ...base, outcome: 'started', payload: {} }).success, false)
  assert.equal(internalEventDeliveryKey(FINANCE.name, REQUEST), `ie:finance.research_requested:${REQUEST}`)
})

test('the kickoff metadata round-trips every folded fire in order', () => {
  const metadata = {
    internalEventKickoff: {
      triggerId: TRIGGER,
      event: FINANCE.name,
      subjectKey: REQUEST,
      events: [
        { deliveryId: DELIVERY, at: '2026-09-28T10:00:00.000Z', payload: { requestId: REQUEST } },
        { deliveryId: TRIGGER, at: '2026-09-28T10:00:05.000Z', payload: { requestId: REQUEST, briefPageId: null } },
      ],
    },
  }
  const parsed = InternalEventKickoffMetadataSchema.parse(JSON.parse(JSON.stringify(metadata)))
  assert.deepEqual(parsed, metadata)
  assert.deepEqual(internalEventKickoffOf(metadata), metadata.internalEventKickoff)
  assert.equal(internalEventKickoffOf({ ticketWorkKickoff: {} }), null)
  const empty = { internalEventKickoff: { ...metadata.internalEventKickoff, events: [] } }
  assert.equal(InternalEventKickoffMetadataSchema.safeParse(empty).success, false, 'a kickoff carries at least one fire')
})

test('a fixture leaves the catalogue again, and nothing derived keeps it', () => {
  unregisterInternalEventFixture(FINANCE)
  assert.equal(internalEventByName(FINANCE.name), null)
  assert.equal(internalEventPurposes().has(FINANCE.purpose), false)
  assert.doesNotMatch(describeAgentTriggerType('event').join('\n'), /finance\.research_requested/)
  assert.equal(InternalEventTriggerConfigSchema.safeParse({ event: FINANCE.name, ...INSTRUCTIONS }).success, false)
  unregisterInternalEventFixture(FINANCE)
})

test('a payload fits inline up to the limit and not a byte past it', () => {
  const shell = JSON.stringify({ text: '' }).length
  assert.equal(internalEventPayloadFits({ text: 'x'.repeat(INTERNAL_EVENT_PAYLOAD_MAX_BYTES - shell) }), true)
  assert.equal(internalEventPayloadFits({ text: 'x'.repeat(INTERNAL_EVENT_PAYLOAD_MAX_BYTES - shell + 1) }), false)
  // Bytes, not characters: a non-ASCII payload is measured as it is sent.
  assert.equal(internalEventPayloadFits({ text: 'č'.repeat(INTERNAL_EVENT_PAYLOAD_MAX_BYTES / 2) }), false)
})
