import * as pools from './filler-pools.js'
import type { BenchMemory } from './types.js'

/**
 * Generated filler: what a team's store fills up with. `near` templates use
 * the labelled sets' own vocabulary (invoices, deploys, reports, escalations)
 * about other clients, services and people, so growth adds look-alikes and not
 * only unrelated noise. Seeded, so every run builds the same store.
 */

const mulberry32 = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

type Draw = {
  pick: <T>(values: readonly T[]) => T
  int: (min: number, max: number) => number
  person: () => string
  client: () => string
  service: () => string
}
type Template = { near: boolean; make: (draw: Draw) => { text: string; about: string } }

const slug = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]+/gu, '')
const near = (make: Template['make']): Template => ({ near: true, make })
const far = (make: Template['make']): Template => ({ near: false, make })

const TEMPLATES: Template[] = [
  // Invoicing, about other clients.
  near(d => { const c = d.client(); return { about: c, text: `${c} invoices go to accounts@${slug(c)}.example and must quote ${d.pick(['their cost centre', 'the contract number', 'a purchase order number', 'the project code'])}; payment terms are ${d.pick([14, 30, 45, 60])} days.` } }),
  near(d => { const c = d.client(); return { about: c, text: `${c} wants ${d.pick(['monthly', 'quarterly', 'fortnightly'])} invoices ${d.pick(['uploaded to their supplier portal', 'sent as a PDF by email', 'posted on paper to head office'])}; ${d.person()} approves them before payment.` } }),
  near(d => { const c = d.client(); return { about: c, text: `${c} is invoiced in ${d.pick(['pounds', 'Swiss francs', 'Czech crowns', 'US dollars', 'zloty'])}, ${d.pick(['one line per site', 'split by department', 'with tax shown separately'])}; send it by the ${d.int(1, 28)}th of each month.` } }),
  near(d => { const c = d.client(); return { about: c, text: `${c} pays only against ${d.pick(['a signed delivery note', 'an approved statement of work', 'a matching order confirmation'])}, and their terms are ${d.pick([7, 21, 30, 90])} days.` } }),
  // Client contacts.
  near(d => { const c = d.client(); const p = d.person(); return { about: c, text: `At ${c}, talk to ${p} about ${d.pick(['anything commercial', 'day-to-day operations', 'technical questions', 'contract changes'])}; they prefer ${d.pick(pools.CHANNELS)} and are unreachable on ${d.pick(pools.WEEKDAYS)}s.` } }),
  near(d => { const c = d.client(); return { about: c, text: `${c}'s lead, ${d.person()}, wants updates in ${d.pick(pools.LANGUAGES)} and ${d.pick(['no longer than a paragraph', 'as a numbered list', 'with screenshots'])}, sent by ${d.pick(pools.CHANNELS)}.` } }),
  near(d => { const c = d.client(); return { about: c, text: `${c} expects ${d.pick(['a casual tone and quick replies', 'formal wording and full sentences', 'short factual notes without greetings'])}; everything goes by ${d.pick(pools.CHANNELS)} to ${d.person()}.` } }),
  // Deploys of other services.
  near(d => { const s = d.service(); return { about: s, text: `${s} deploys only ${d.pick(['on Mondays before noon', 'during the Wednesday release window', 'after the nightly batch finishes', 'on the first working day of the month'])}; ${d.pick(['run the smoke suite', 'take a database snapshot', 'warm the cache', 'announce it in the release channel'])} before promoting.` } }),
  near(d => { const s = d.service(); return { about: s, text: `${s} can be deployed any time, but ${d.pick(['its queue must be drained first', 'the workers need a rolling restart afterwards', 'the schema cache has to be cleared afterwards', 'the feature toggles must be re-synced'])}.` } }),
  near(d => { const s = d.service(); return { about: s, text: `${s} needs ${d.pick(['one approval from its owning team', 'a sign-off from the product owner', 'two reviewers'])} and a canary at ${d.pick([1, 2, 10, 25])}% traffic for ${d.pick([10, 15, 45, 60])} minutes before full rollout.` } }),
  near(d => { const s = d.service(); return { about: s, text: `${s} deploys must avoid ${d.pick(['the last three days of the month', 'the lunchtime peak', 'Sunday evenings', 'the hour after midnight UTC'])} because ${d.pick(['settlement runs then', 'traffic doubles', 'reports are generated', 'backups are taken'])}.` } }),
  // Weekly reports of other projects.
  near(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `The ${p} weekly report goes out on ${d.pick(pools.WEEKDAYS)} as ${d.pick(['a one-page PDF', 'a short email', 'three slides', 'a paragraph in the project channel'])}, and copies ${d.person()}.` } }),
  near(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `${p}'s weekly update ${d.pick(['lists decisions needed first', 'starts with the budget line', 'shows a timeline chart', 'is a checklist of deliverables'])}; the sponsor ${d.pick(['replies only when something slips', 'forwards it to the board', 'reads it on Monday mornings'])}.` } }),
  near(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `${p} gets no weekly report: the client asked for ${d.pick(['a monthly steering call', 'a shared live dashboard', 'a written summary at each milestone'])} instead.` } }),
  // Escalations for other systems.
  near(d => { const s = d.pick(pools.SYSTEMS); return { about: s, text: `${s} incidents page ${d.pick(['the platform on-call', 'the owning team lead', 'the duty manager'])} first, then ${d.person()} after ${d.pick([10, 20, 30])} minutes without acknowledgement.` } }),
  near(d => { const s = d.pick(pools.SYSTEMS); return { about: s, text: `${s} outages are escalated to ${d.person()}, and ${d.pick(['the status page is updated', 'support is briefed', 'a holding message is posted'])} within ${d.pick([5, 15, 20])} minutes.` } }),
  near(d => { const s = d.pick(pools.SYSTEMS); return { about: s, text: `${s} failures are not paged at night; they wait for the ${d.pick(pools.TEAMS)} team at ${d.pick(['07:30', '08:30', '09:00'])}.` } }),
  // Teammates.
  near(d => { const p = d.person(); return { about: p, text: `${p} reviews pull requests ${d.pick(['after lunch', 'on Tuesdays and Thursdays', 'at the end of the day'])} and wants ${d.pick(['a screenshot for every interface change', 'tests in the same change', 'a linked ticket'])}.` } }),
  near(d => { const p = d.person(); return { about: p, text: `${p} prefers ${d.pick(['a short call', 'a diagram', 'a written comparison table'])} for decisions and does not decide ${d.pick(['by email', 'in stand-up', 'on Fridays'])}.` } }),
  near(d => { const p = d.person(); return { about: p, text: `${p} works ${d.pick(['mornings only', 'three days a week', 'compressed hours'])} and is off on ${d.pick(pools.WEEKDAYS)}s; urgent things go to ${d.person()} that day.` } }),
  near(d => { const p = d.person(); return { about: p, text: `${p} answers fastest between ${d.pick(['9:00 and 11:00', '13:00 and 15:00', '16:00 and 18:00'])} ${d.pick(pools.CITIES)} time and ignores messages without a clear ask.` } }),
  // Vendors.
  near(d => { const v = d.pick(pools.VENDORS); return { about: v, text: `The ${v} contract renews every ${d.pick(pools.MONTHS)}; notice must be given ${d.pick([30, 45, 90])} days before, and ${d.person()} owns the negotiation.` } }),
  near(d => { const v = d.pick(pools.VENDORS); return { about: v, text: `${v} licences are bought per seat annually in ${d.pick(pools.MONTHS)}; ${d.pick(['seats can be reassigned but not refunded', 'the minimum order is 25 seats', 'extra seats are billed pro rata'])}.` } }),
  near(d => { const v = d.pick(pools.VENDORS); return { about: v, text: `${v} renews automatically each ${d.pick(pools.MONTHS)} unless cancelled ${d.pick([30, 90, 120])} days ahead.` } }),
  // Environments of other products.
  near(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `The ${p} staging site is at staging.${slug(p)}.example behind ${d.pick(['the VPN', 'single sign-on', 'an allow-list'])}; the shared login is in the '${p} test' vault.` } }),
  near(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `${p} has no staging of its own: test against the '${d.pick(['sandbox', 'training', 'preview'])}-${d.int(1, 9)}' tenant, which is wiped every ${d.pick(pools.WEEKDAYS)} night.` } }),
  near(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `${p} test builds are shared through ${d.pick(['an internal download page', 'the device management tool', 'a nightly email'])}; ask ${d.person()} for access.` } }),
  // Tickets, errors, flags, budgets, requests.
  near(d => { const n = d.int(1000, 9999); return { about: `KM-${n}`, text: `Ticket KM-${n}: ${d.pick(pools.PROBLEMS)} was caused by ${d.pick(pools.CAUSES)}; ${d.pick(pools.FIXES)} fixed it.` } }),
  near(d => { const n = d.int(2000, 9999); const p = d.pick(pools.PARTNERS); return { about: `E${n}`, text: `Error E${n} from the ${p} API means ${d.pick(pools.ERROR_MEANINGS)}.` } }),
  near(d => { const f = `${d.pick(['search', 'profile', 'orders', 'onboarding', 'reports'])}_v${d.int(2, 6)}_${d.pick(['inline_edit', 'smart_sort', 'quick_add', 'new_header', 'bulk_actions', 'compact_rows'])}`; return { about: f, text: `The feature flag \`${f}\` ${d.pick(pools.FLAG_STATES)}.` } }),
  near(d => { const t = d.pick(pools.DEPARTMENTS); return { about: `${t} budget`, text: `The ${t} budget for Q${d.int(1, 4)} is ${d.int(4, 95) * 1000} euros.` } }),
  near(d => { const t = d.pick(pools.REQUEST_THINGS); return { about: `${t.toLowerCase()} requests`, text: `${t} requests go through ${d.pick(['the facilities form', 'the office manager', 'the IT desk', 'the people team'])} at least ${d.int(1, 6)} weeks ahead.` } }),
  // Unrelated facts.
  far(d => { const p = d.person(); return { about: p, text: `${p} is allergic to ${d.pick(pools.FOODS)}, so team lunches avoid it.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p}'s birthday is on ${d.int(1, 28)} ${d.pick(pools.MONTHS)}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} moved to the ${d.pick(pools.CITIES)} office in ${d.pick(pools.MONTHS)}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} speaks ${d.pick(pools.LANGUAGES)} and is learning ${d.pick(pools.LANGUAGES)}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} drinks ${d.pick(pools.DRINKS)} and never takes meetings before ${d.pick(['9:30', '10:00', '11:00'])}.` } }),
  far(d => { const c = d.pick(pools.CITIES); return { about: `${c} office`, text: `The ${c} office has ${d.int(12, 140)} desks and ${d.int(2, 9)} meeting rooms.` } }),
  far(d => { const c = d.pick(pools.CITIES); return { about: `${c} office`, text: `Parking at the ${c} office is ${d.pick(['first come, first served', 'booked a day ahead', 'for visitors only', 'shared with the building next door'])}.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c} uses our product mainly for ${d.pick(pools.USE_CASES)} across ${d.int(2, 240)} sites.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c} churned in ${d.pick(pools.MONTHS)} because of ${d.pick(pools.CHURN_REASONS)}.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c}'s account manager is ${d.person()}.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c} signed a ${d.int(1, 5)}-year contract worth ${d.int(8, 320) * 1000} euros a year.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c} asked for ${d.pick(pools.FEATURES)} in their last review call.` } }),
  far(d => { const c = d.client(); return { about: c, text: `${c}'s contract includes ${d.int(4, 80)} hours of support a month.` } }),
  far(d => { const s = d.service(); return { about: s, text: `The ${s} test suite takes about ${d.int(2, 55)} minutes and is flaky on ${d.pick(pools.FLAKY_THINGS)}.` } }),
  far(d => { const s = d.service(); return { about: s, text: `${s} is written in ${d.pick(pools.CODE_LANGUAGES)} and owned by the ${d.pick(pools.TEAMS)} team.` } }),
  far(d => { const s = d.service(); return { about: s, text: `${s} stores its data in ${d.pick(pools.DATABASES)} and caches in ${d.pick(pools.CACHES)}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} is the expert on ${d.pick(pools.EXPERT_TOPICS)}; ask before changing it.` } }),
  far(d => { const m = d.pick(pools.MONTHS); return { about: `${m} retrospective`, text: `In the ${m} retrospective the ${d.pick(pools.TEAMS)} team agreed to ${d.pick(pools.RETRO_ACTIONS)}.` } }),
  far(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `The ${p} kickoff was on ${d.int(1, 28)} ${d.pick(pools.MONTHS)}; ${d.person()} is the sponsor.` } }),
  far(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `${p} is ${d.int(3, 40)}% over budget, mostly because of ${d.pick(pools.OVERRUN_REASONS)}.` } }),
  far(d => { const p = d.pick(pools.PROJECTS); return { about: p, text: `${p} uses ${d.pick(pools.TOOLS)} for tickets and ${d.pick(pools.TOOLS)} for documents.` } }),
  far(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `${p} supports ${d.int(2, 31)} languages; ${d.pick(pools.LANGUAGES)} was added in ${d.pick(pools.MONTHS)}.` } }),
  far(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `${p} had ${d.int(2, 900) * 100} active users in ${d.pick(pools.MONTHS)}.` } }),
  far(d => { const p = d.pick(pools.PRODUCTS); return { about: p, text: `The most requested ${p} feature is ${d.pick(pools.FEATURES)}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} asked not to be contacted during ${d.pick(['school holidays', 'the last week of each quarter', 'their parental leave', 'conference season'])}.` } }),
  far(d => { const t = d.pick(pools.TEAMS); return { about: `${t} team`, text: `The ${t} team's lunch is on ${d.pick(pools.WEEKDAYS)}s at ${d.pick(['the noodle bar', 'the canteen', 'the bakery on the corner', 'the market hall'])}.` } }),
  far(d => { const v = d.pick(pools.VENDORS); return { about: v, text: `${v}'s support line is slow; ${d.pick(['use their chat instead', 'email the account manager', 'open tickets before 10:00'])}.` } }),
  far(d => { const p = d.person(); return { about: p, text: `${p} mentors ${d.person()} this year.` } }),
  far(d => { const t = d.pick(pools.DEPARTMENTS); return { about: `${t} team`, text: `The ${t} team's planning day is the first ${d.pick(pools.WEEKDAYS)} of each quarter.` } }),
]

/** `count` distinct filler memories, none repeating a labelled text. */
export const buildFiller = (count: number, taken: ReadonlySet<string>): BenchMemory[] => {
  const random = mulberry32(20261110)
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!
  const int = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1))
  const draw: Draw = {
    pick, int,
    person: () => `${pick(pools.FIRST_NAMES)} ${pick(pools.SURNAMES)}`,
    client: () => `${pick(pools.COMPANY_PREFIXES)} ${pick(pools.COMPANY_SUFFIXES)}`,
    service: () => `${pick(pools.SERVICE_STEMS)}${pick(pools.SERVICE_SUFFIXES)}`,
  }
  const seen = new Set(taken)
  const out: BenchMemory[] = []
  let attempts = 0
  while (out.length < count) {
    if (++attempts > count * 50) throw new Error('The filler templates cannot make that many distinct memories.')
    const template = pick(TEMPLATES)
    const made = template.make(draw)
    if (seen.has(made.text)) continue
    seen.add(made.text)
    out.push({ id: `filler/${String(out.length).padStart(6, '0')}`, group: 'filler', family: null, text: made.text,
      about: made.about, ageDays: int(1, 400), supersededBy: null, near: template.near })
  }
  return out
}
