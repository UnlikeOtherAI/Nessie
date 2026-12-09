// The 8 Dec 2026 incident, replayed: a Sales Director researching 30 Czech
// venues on a 128k window. The scripted model knows only what is in the
// context it is handed — after a condensation, the note, the work log and the
// plan — exactly like a real model, so it reads a page again whenever its own
// context no longer shows that it has one.

import type { InferenceResult, InvocationRecord, ProviderMessage, ProviderToolCall } from '@nessie/runtime'
import { estimateMessagesTokens } from '../../src/run/context-management.js'

export const VENUES = [
  'Hospoda U Kocoura', 'Kavárna Slavia', 'Lokál Dlouhá', 'U Fleků', 'Café Louvre', 'Pivnice U Rudolfina',
  'Kavárna Místo', 'Hostinec U Tunelu', 'Bistro Proti Proudu', 'Restaurace Mincovna', 'U Zlatého tygra',
  'Kavárna co hledá jméno', 'Vinárna U Sv. Klimenta', 'Hospůdka Na Hradbách', 'Café Imperial', 'U Pinkasů',
  'Kantýna', 'Pivovarský dům', 'Kavárna Liberál', 'Hospoda Na Slamníku', 'U Vejvodů', 'Café Savoy',
  'Restaurace Na Kopci', 'U Medvídků', 'Kafe Karlín', 'Hospoda Bašta', 'Bistro Kolektiv', 'U Bulínů',
  'Kavárna Pražírna', 'Hostinec U Kalendů',
] as const

export const url = (index: number): string => `https://venue-${index}.cz/`
export const address = (index: number): string => `info@venue-${index}.cz`
/** A venue's page: enough text that a 128k window fills after a handful of venues. */
export const page = (index: number): string => `Venue ${index} page. ${VENUES[index]} welcomes guests. Contact `
  + `${address(index)}. Opened a new garden this spring. `.padEnd(30_000, 'Menu and opening hours. ')

const text = (messages: ProviderMessage[]): string => messages.map(message => message.content ?? '').join('\n')
const SAVE_NOTICE = /working context is nearly full and older material will be condensed/
const notGranted = (all: string): boolean => all.includes('"notGranted":true') || all.includes('not available catalog:')
const saved = (all: string, index: number): boolean => all.includes(`"${address(index)}"`)
/** The model's own context shows the venue's page, or a log entry that it read it. */
const known = (all: string, index: number): boolean => all.includes(`url:${url(index)}`)
  || all.includes(`Venue ${index} page.`)
/** The page itself is in context, not only its log entry. */
const inHand = (all: string, index: number): boolean => all.includes(`Venue ${index} page.`)

export type ReplayCounters = {
  catalogSearches: number; fetchesInSaveTurn: number; requests: ProviderMessage[][]
  /** Condensations so far when each request was made. */
  epochs: number[]
}

let callIds = 0
const call = (toolName: string, args: Record<string, unknown>): ProviderToolCall =>
  ({ toolCallId: `replay-${++callIds}`, toolName, arguments: args })

const prepare = (index: number) => call('clients_message_prepare', { request: 'First emails to 30 venues',
  messages: [{ to: { address: address(index), name: VENUES[index] }, subject: 'A garden worth a party',
    body: `Dobrý den, viděli jsme novou zahrádku ${VENUES[index]}…`, reason: 'New garden this spring',
    findings: [{ text: `${VENUES[index]} opened a new garden this spring`, evidenceId: 'site' }],
    evidence: [{ id: 'site', kind: 'web', title: 'Venue website', href: url(index) }] }] })
const tick = (indexes: number[]) => call('context_view', { action: 'plan',
  items: indexes.map(index => ({ id: `p${index + 1}`, status: 'done' })) })

const answer = (messages: ProviderMessage[], toolCalls: ProviderToolCall[], outputText = ''): InferenceResult => ({
  correlationId: undefined, finishReason: undefined, model: 'replay-model', provider: 'openai', requestId: 'replay',
  outputText, toolCalls,
  // The provider counts a little more than chars/4, as real tokenizers do on JSON and Czech.
  invocations: [{ usage: { inputTokens: Math.ceil(estimateMessagesTokens(messages) / 0.9) } } as InvocationRecord],
})

/** One turn of a careful but forgetful Sales Director. */
export const salesDirector = (counters: ReplayCounters) => async (messages: ProviderMessage[]) => {
  counters.requests.push(messages.map(message => ({ ...message })))
  const all = text(messages)
  // The save notice is the last thing in the save turn's request.
  const lastUser = messages.at(-1)?.role === 'user' ? messages.at(-1)!.content ?? '' : ''
  // The incident: with nothing in context saying a to-do tool is absent, it searched for one.
  if (!notGranted(all)) {
    counters.catalogSearches += 1
    return answer(messages, [call('tool_catalog', { action: 'search', query: 'todo checklist' })])
  }
  if (!all.includes('Steps:')) {
    return answer(messages, [call('context_view', { action: 'plan',
      items: VENUES.map(venue => ({ text: venue })), rules: 'One email per call, saved as soon as written.' })])
  }
  const unsaved = VENUES.map((_, index) => index).filter(index => !saved(all, index))
  if (!unsaved.length) return answer(messages, [], 'All 30 first emails wait in the Outbox.')
  const ready = unsaved.filter(index => inHand(all, index))
  const next = unsaved.find(index => !known(all, index))
  if (SAVE_NOTICE.test(lastUser) && (ready.length || next !== undefined)) {
    // The save turn: save everything finished, tick it, and (as in the incident) fetch one more page.
    if (next !== undefined) counters.fetchesInSaveTurn += 1
    return answer(messages, [...ready.map(prepare), ...(ready.length ? [tick(ready)] : []),
      ...(next !== undefined ? [call('web_fetch', { url: url(next) })] : [])])
  }
  if (ready.length) {
    return answer(messages, [...ready.map(prepare), tick(ready),
      ...(next !== undefined ? [call('web_fetch', { url: url(next) })] : [])])
  }
  // Its context shows the page was read but not the page itself: it reads it again.
  const reread = unsaved.find(index => known(all, index))
  return answer(messages, [call('web_fetch', { url: url(reread ?? next!) })])
}

/**
 * A run that keeps rereading the same five pages and never saves anything. A
 * fragment makes each call differ, as a model's rephrasing does, so the exact
 * repeat guard does not answer it; the page and its log entry are the same.
 */
export const stuckAgent = (counters: ReplayCounters) => async (messages: ProviderMessage[]) => {
  counters.requests.push(messages.map(message => ({ ...message })))
  const turn = counters.requests.length
  return answer(messages, [call('web_fetch', { url: `${url(turn % 5)}#visit-${turn}` })])
}
