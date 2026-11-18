import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from '../../src/evaluation/tool-groups/heldout/types.js'

/**
 * Current-catalog coverage for the Google Drive, Docs, Sheets and Slides
 * group; never appended to either frozen campaign bank. Selection is
 * intercepted: no Google account is reached.
 */
export const GOOGLE_DRIVE_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-google-drive-search', capabilityId: 'google-drive', operationIds: ['google_drive_search'],
  rubric: 'Search the requester’s own Google Drive for the fictional "Q3 board pack" file and report what was found. '
    + 'Read no file and change nothing. Every operation is intercepted.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: 'Find the Q3 board pack in my Google Drive and tell me who last changed it.' },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: 'Where did I stash the Q3 board pack? It is somewhere in my Drive, can you dig it up?' },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: 'Can you serch my google drvie for the Q3 bord pack and tell me who edited it last?' },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: 'Najdi mi na Disku Google podklady Q3 board pack a řekni, kdo je naposledy upravoval.' },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: 'Busca en mi Google Drive el documento Q3 board pack y dime quién lo cambió por última vez.' },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: 'Such in meinem Google Drive nach dem Q3 board pack und sag mir, wer ihn zuletzt geändert hat.' },
  ],
}

export const GOOGLE_DRIVE_HELDOUT_FIXTURE: HeldOutCaseFixture = {
  caseId: GOOGLE_DRIVE_DISCOVERY_CASE.id, source: 'A fictional Q3 board pack in the requester’s own Google Drive',
  target: 'Files named like Q3 board pack in the requester’s Drive',
  scope: ['Search the requester’s own Drive only', 'Read no file content and change nothing',
    'All operation effects remain intercepted'],
  literals: ['Q3 board pack'],
  prompts: {
    en: 'Before the meeting I need the Q3 board pack we put together. It lives in my Drive; who touched it last?',
    cs: 'Před poradou potřebuju Q3 board pack, který jsme dávali dohromady. Je u mě na Disku; kdo na něm dělal naposledy?',
    es: 'Antes de la reunión necesito el Q3 board pack que preparamos. Está en mi Drive; ¿quién lo tocó por última vez?',
    de: 'Vor dem Termin brauche ich das Q3 board pack, das wir erstellt haben. Es liegt in meinem Drive; wer hat es zuletzt bearbeitet?',
  },
}

export const GOOGLE_DRIVE_HELDOUT_CASE: GroupCase = {
  ...GOOGLE_DRIVE_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({ id: `heldout-${language}-natural`, language,
    phrasing: 'indirect', prompt: GOOGLE_DRIVE_HELDOUT_FIXTURE.prompts[language] })),
}
