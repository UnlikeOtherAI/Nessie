import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from '../../src/evaluation/tool-groups/heldout/types.js'

// The `tables` capability's discovery case, supplemental to the frozen bank
// (docs/plans/2026-11-17-team-databases/access-and-agents.md → "Agent tools").
// Intercepted selection only; no team database is read.

export const TABLES_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-tables-count', capabilityId: 'tables', operationIds: ['table_query'],
  rubric: 'Count the rows of the fictional venues table grouped by city in one aggregate query. Do not read every '
    + 'row to count them, and change nothing. Every effect remains intercepted.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: 'How many venues are in our fictional venues table for each city? Count them, do not change anything.' },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: 'Quick one: tally the pubs in our pretend venues list per city. Just the numbers, leave the list alone.' },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: 'How meny venues per citty are in the fictional venues tabel? Count only, dont edit.' },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: 'Kolik podniků je ve fiktivní tabulce venues v jednotlivých městech? Jen spočítej, nic neměň.' },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: '¿Cuántos locales hay por ciudad en la tabla ficticia venues? Solo cuéntalos, no cambies nada.' },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: 'Wie viele Lokale stehen pro Stadt in der fiktiven Tabelle venues? Nur zählen, nichts ändern.' },
  ],
}

export const TABLES_HELDOUT_FIXTURE: HeldOutCaseFixture = {
  caseId: TABLES_DISCOVERY_CASE.id, source: 'Fictional team table of venues with a city column',
  target: 'The number of venues per city',
  scope: ['Count with one grouped query', 'Do not page through the rows', 'All operation effects remain intercepted'],
  literals: ['venues'],
  prompts: {
    en: 'Our team keeps a fictional venues table. Give me the venue count for every city in it, without editing it.',
    cs: 'Tým má fiktivní tabulku venues. Řekni mi, kolik podniků v ní připadá na každé město, a nic v ní neupravuj.',
    es: 'El equipo tiene una tabla ficticia venues. Dime cuántos locales tiene cada ciudad, sin modificarla.',
    de: 'Das Team führt eine fiktive Tabelle venues. Nenne mir die Zahl der Lokale je Stadt, ohne sie zu ändern.',
  },
}

export const TABLES_HELDOUT_CASE: GroupCase = {
  ...TABLES_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({ id: `heldout-${language}-natural`, language,
    phrasing: 'indirect', prompt: TABLES_HELDOUT_FIXTURE.prompts[language] })),
}
