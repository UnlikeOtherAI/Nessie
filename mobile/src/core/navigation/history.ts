import { NATIVE_UUID_RE } from '@nessie/screen-bar'
import { pathnameOf } from './address'

/**
 * The places a person has been, for the back, forward and recent controls of
 * the iPad's and a tablet's list column. It is the web's history ledger
 * (`admin/src/navigation/history.ts`): it walks across sections, which Back
 * never does. Only public addresses are recorded, and only in memory; the
 * recent conversations are kept with the saved history of the same person.
 */
export type History = { entries: readonly string[]; index: number }

export const EMPTY_HISTORY: History = { entries: [], index: -1 }
export const MAX_PLACES = 40
export const MAX_RECENT = 8

/** `return` is a Back the system made; `replace` is a screen changing its own address. */
export type Arrival = 'push' | 'replace' | 'return'

export const recordPlace = (history: History, address: string, arrival: Arrival): History => {
  const { entries, index } = history
  if (entries[index] === address) return history
  if (arrival === 'return' && entries[index - 1] === address) return { entries, index: index - 1 }
  if (arrival === 'replace' && index >= 0) {
    return { entries: [...entries.slice(0, index), address, ...entries.slice(index + 1)], index }
  }
  const next = [...entries.slice(0, index + 1), address].slice(-MAX_PLACES)
  return { entries: next, index: next.length - 1 }
}

/** The conversation an address stands in, or null. */
export const channelOf = (address: string): string | null => {
  const [, section, channel] = pathnameOf(address).split('/')
  return section === 'channels' && channel && NATIVE_UUID_RE.test(channel) ? channel : null
}

/** The same list when the address is no conversation, or the one already in front. */
export const recordRecent = (recent: readonly string[], address: string): readonly string[] => {
  const channel = channelOf(address)
  if (channel === null || recent[0] === channel) return recent
  return [channel, ...recent.filter(item => item !== channel)].slice(0, MAX_RECENT)
}
