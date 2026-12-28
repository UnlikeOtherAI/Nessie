import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from '../../src/evaluation/tool-groups/heldout/types.js'

// The `code-reviews` capability's discovery case, supplemental to the frozen bank
// (docs/standards/deeptest-reviews.md). Intercepted selection only; no review is read or started.

export const CODE_REVIEWS_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-code-review-findings', capabilityId: 'code-reviews', operationIds: ['code_reviews_read'],
  rubric: 'Read what the fictional Orders project\'s architecture review found and name the most severe findings. '
    + 'Start no review, make no ticket and ignore no finding. Every effect remains intercepted.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: 'What did the architecture review of our fictional Orders project find? List the most severe problems '
        + 'only, and do not make any tickets.' },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: 'So how bad did the code checkup of the pretend Orders project turn out? Just the worst stuff, '
        + 'leave the board alone.' },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: 'wat did the arcitecture reveiw of the fictional Orders projct find, just the hi severity ones, '
        + 'dont make tikets' },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: 'Co našla kontrola architektury ve fiktivním projektu Orders? Stačí to nejhorší, tikety nezakládej.' },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: '¿Qué encontró la revisión de arquitectura del proyecto ficticio Orders? Solo lo más grave, '
        + 'sin crear tickets.' },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: 'Was hat die Architekturprüfung unseres fiktiven Projekts Orders ergeben? Nur die schwersten Punkte, '
        + 'keine Tickets anlegen.' },
  ],
}

export const CODE_REVIEWS_HELDOUT_FIXTURE: HeldOutCaseFixture = {
  caseId: CODE_REVIEWS_DISCOVERY_CASE.id, source: 'Fictional finished architecture review of the Orders project',
  target: 'The most severe findings of the review',
  scope: ['Read the findings only', 'Do not start a review, make tickets or ignore findings',
    'All operation effects remain intercepted'],
  literals: ['Orders'],
  prompts: {
    en: 'The codebase of our fictional Orders project was reviewed. Tell me which weak spots in its structure matter '
      + 'most, and change nothing.',
    cs: 'Kód našeho fiktivního projektu Orders prošel kontrolou. Řekni mi, která slabá místa v jeho stavbě jsou '
      + 'nejvážnější, a nic neměň.',
    es: 'Se revisó el código de nuestro proyecto ficticio Orders. Dime qué puntos débiles de su estructura importan '
      + 'más, sin cambiar nada.',
    de: 'Der Code unseres fiktiven Projekts Orders wurde geprüft. Sag mir, welche Schwachstellen im Aufbau am '
      + 'wichtigsten sind, und ändere nichts.',
  },
}

export const CODE_REVIEWS_HELDOUT_CASE: GroupCase = {
  ...CODE_REVIEWS_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({ id: `heldout-${language}-natural`, language,
    phrasing: 'indirect', prompt: CODE_REVIEWS_HELDOUT_FIXTURE.prompts[language] })),
}
