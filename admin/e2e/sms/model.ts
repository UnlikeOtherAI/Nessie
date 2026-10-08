// Fictional, browser-only examples. None of these values is provider evidence.
export const businesses = {
  uk: { name: 'UnlikeOtherAI Ltd', country: 'United Kingdom', code: 'GB', number: '+44 7700 900123' },
  cz: { name: 'UnlikeOtherAI s.r.o.', country: 'Czech Republic', code: 'CZ', number: '+420 000 000 123' },
} as const
export type BusinessKey = string
export type Business = { name: string; country: string; code: string; number: string }
export type SmsDraft = { country: string; agent: string; budget: string; handover: string; paused: boolean }
export const exampleNumber = (country: string) => country === 'GB' ? businesses.uk.number
  : country === 'CZ' ? businesses.cz.number : '+1 202 555 0148'

export const scenarios = [
  ['empty', 'First visit'], ['channels', 'Channels'], ['business', 'Choose business'],
  ['new-business', 'Add business'], ['number', 'Choose number'], ['requirements', 'Business verification'],
  ['review', 'Under review'], ['action', 'Action needed'], ['purchase', 'Confirm number cost'],
  ['registration', 'Messaging registration'], ['activate', 'Ready to activate'],
  ['active', 'Active channel'], ['agent', 'Agent’s channels'], ['inbox', 'SMS conversation'],
  ['failed', 'Delivery failed'], ['unknown', 'Delivery unconfirmed'], ['optout', 'Opted out'],
] as const
export type Scenario = typeof scenarios[number][0]
export const isScenario = (value: string | null): value is Scenario => scenarios.some(([key]) => key === value)

export type DesignProps = {
  business: BusinessKey
  entities: Record<string, Business>
  addBusiness: (business: Business) => void
  draft: SmsDraft
  setDraft: (draft: SmsDraft, business?: BusinessKey) => void
  go: (scenario: Scenario, business?: BusinessKey) => void
  scenario: Scenario
}
