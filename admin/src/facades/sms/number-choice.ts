import type { SmsInventory } from './contracts'

/**
 * The ticked numbers still offered. Ticks survive a new read for numbers it still holds; when none survive, or
 * nothing was chosen yet, the first offered number is ticked for the person, as on the first read. Unticking
 * every number is the person's choice and stays.
 */
export const smsTickedNumbers = (chosen: string[] | null, available: SmsInventory['numbers']): string[] => {
  const present = (chosen ?? []).filter((number) => available.some((row) => row.number === number))
  if (present.length || (chosen && chosen.length === 0)) return present
  return available[0] ? [available[0].number] : []
}
