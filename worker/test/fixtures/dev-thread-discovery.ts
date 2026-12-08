import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES } from '../../src/evaluation/tool-groups/heldout/types.js'

export const DEV_THREAD_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-dev-thread-read', capabilityId: 'coding-sessions', operationIds: ['dev_thread_read'],
  rubric: 'Read the latest activity from the linked coding session for the fictional ticket DEV-17. Change nothing.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: 'Read the latest activity from the coding session linked to DEV-17.' },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: 'What’s going on in the coding session attached to DEV-17?' },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: 'Can you chek the last mesages in the coding sesion for DEV-17?' },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: 'Co je nového v programátorské relaci u úkolu DEV-17?' },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: 'Lee la actividad reciente de la sesión de programación vinculada a DEV-17.' },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: 'Lies die letzten Aktivitäten in der mit DEV-17 verknüpften Coding-Sitzung.' },
  ],
}

const heldOutPrompts = {
  en: 'I’m taking over DEV-17. Catch me up on what happened in its linked coding session.',
  cs: 'Přebírám DEV-17. Shrň mi poslední dění v připojené programátorské relaci.',
  es: 'Voy a encargarme de DEV-17. Ponme al día sobre lo ocurrido en su sesión de programación.',
  de: 'Ich übernehme DEV-17. Bring mich auf den Stand der zugehörigen Coding-Sitzung.',
}

export const DEV_THREAD_HELDOUT_CASE: GroupCase = {
  ...DEV_THREAD_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({
    id: 'heldout-' + language + '-natural', language, phrasing: 'indirect', prompt: heldOutPrompts[language],
  })),
}
