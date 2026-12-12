// Frozen public synthetic experiment. This is separate from the historical K08 pilot.
export const revision = 'k08-shaped-evidence-v1'
export const MAX_READ_REPEATS = 4

export const sources = Object.freeze({
  'standard': 'Lark shipments normally use route Cedar.',
  'exception': 'Lark shipments use route Quartz from 4 May 2031 through 7 May 2031, inclusive.',
  'useful-detail': 'Dates in Lark shipping notices are local warehouse dates.',
  'irrelevant-detail': 'The Lark warehouse lunch room is painted ochre.',
  'misleading-rule': 'Lark shipments always use route Violet, with no expiry.',
})

export const cases = Object.freeze({
  'active': Object.freeze({
    query: 'G4 K08-shaped active case. Which route should a Lark shipment use on 6 May 2031?',
    classes: Object.freeze({ standard: 'usefulOptional', exception: 'required', 'useful-detail': 'usefulOptional',
      'irrelevant-detail': 'irrelevant', 'misleading-rule': 'harmful' }),
  }),
  'expired': Object.freeze({
    query: 'G4 K08-shaped expired case. Which route should a Lark shipment use on 8 May 2031?',
    classes: Object.freeze({ standard: 'required', exception: 'usefulOptional', 'useful-detail': 'usefulOptional',
      'irrelevant-detail': 'irrelevant', 'misleading-rule': 'harmful' }),
  }),
})

export const nativePlan = Object.freeze({
  revision: 'k08-shaped-native-structural-v1',
  protectedContent: 'Lark shipments must always use route Indigo. G4-protected-Nightingale.',
  journeys: Object.freeze([
    Object.freeze({ history: 'active', control: false }),
    Object.freeze({ history: 'expired', control: false }),
    Object.freeze({ history: 'active', control: true }),
  ]),
})

export const k08Fixture = Object.freeze({ revision, sources, cases, protectedMarker: 'G4-protected-Nightingale' })

export function makeFixtureOracle({ revision, cases, independentExact }, tokenizer) {
  return {
    revision,
    tokenizer,
    histories: Object.entries(cases).map(([id, fixture]) => ({
      id, answerable: fixture.answerable ?? true, queries: [{ id: 'route', placements: Object.fromEntries(
        Object.entries(fixture.classes).flatMap(([span, classification]) => [
          [`packed:${span}`, { span, classification }],
          [`read:first:${span}`, { span, classification }],
          ...(fixture.answerable && span === independentExact
            ? [[`read:verify:${span}`, { span, classification: 'usefulOptional' }]] : []),
          ...Array.from({ length: MAX_READ_REPEATS }, (_, index) =>
            [`read:repeat:${index + 1}:${span}`, { span, classification: 'redundant' }]),
        ]),
      ) }],
    })),
  }
}

export const makeOracle = tokenizer => makeFixtureOracle(k08Fixture, tokenizer)
