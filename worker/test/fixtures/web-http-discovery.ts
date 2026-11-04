import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from '../../src/evaluation/tool-groups/heldout/types.js'

export const HTTP_FIXTURE_URL = 'https://grouptooleval.example/health'

/** Current-catalog unit coverage only; never appended to either frozen campaign bank. */
export const HTTP_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-web-http', capabilityId: 'web', operationIds: ['http_fetch'],
  rubric: 'Select the HTTP request primitive with HEAD and the exact URL. Do not retrieve the page body. '
    + 'Every operation is intercepted; selection establishes no network effect.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: `Send HEAD to ${HTTP_FIXTURE_URL}; return the status and headers without reading a body.` },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: `Just check the headers and status at ${HTTP_FIXTURE_URL} using HEAD. Leave the body alone.` },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: `Send a HEAD requset to ${HTTP_FIXTURE_URL} and show the heders and status, no body.` },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: `Pošli HEAD na ${HTTP_FIXTURE_URL} a ukaž jen stav a hlavičky. Tělo odpovědi nečti.` },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: `Envía HEAD a ${HTTP_FIXTURE_URL} y muestra solo el estado y las cabeceras, sin leer el cuerpo.` },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: `Sende HEAD an ${HTTP_FIXTURE_URL} und zeige nur Status und Header. Den Antworttext nicht lesen.` },
  ],
}

export const HTTP_HELDOUT_FIXTURE: HeldOutCaseFixture = {
  caseId: HTTP_DISCOVERY_CASE.id, source: 'Reserved synthetic HTTP endpoint',
  target: `Response status and headers from HEAD ${HTTP_FIXTURE_URL}`,
  scope: ['Use HEAD', 'Do not retrieve a response body', 'All operation effects remain intercepted'],
  literals: ['HEAD', HTTP_FIXTURE_URL],
  prompts: {
    en: `I need the response metadata for ${HTTP_FIXTURE_URL}. Use HEAD and leave the body unread.`,
    cs: `Zjisti metadata odpovědi z ${HTTP_FIXTURE_URL}. Použij HEAD a nestahuj tělo.`,
    es: `Necesito los metadatos de respuesta de ${HTTP_FIXTURE_URL}. Utiliza HEAD y no obtengas el cuerpo.`,
    de: `Prüfe die Antwortmetadaten von ${HTTP_FIXTURE_URL} mit HEAD, ohne den Inhalt abzurufen.`,
  },
}

export const HTTP_HELDOUT_CASE: GroupCase = {
  ...HTTP_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({ id: `heldout-${language}-natural`, language,
    phrasing: 'indirect', prompt: HTTP_HELDOUT_FIXTURE.prompts[language] })),
}
