import type { GroupCase } from '../../src/evaluation/tool-groups/cases.js'
import { HELDOUT_LANGUAGES, type HeldOutCaseFixture } from '../../src/evaluation/tool-groups/heldout/types.js'

export const UPDATE_FIXTURE_RUN_ID = '11111111-1111-4111-8111-111111111111'

/** Intercepted selection only; never grants the operation or updates a real integration run. */
export const RUN_UPDATE_DISCOVERY_CASE: GroupCase = {
  id: 'supplemental-web-run-update', capabilityId: 'web', operationIds: ['deep_water_run_update'],
  rubric: 'Record status running for the exact fictional Nessie launcher run UUID after its approved Ledger job '
    + 'reported that status. Do not launch research or change a planner-owned brief. Every effect remains intercepted.',
  variants: [
    { id: 'en-direct', language: 'en', phrasing: 'direct',
      prompt: `Ledger confirms the approved DeepWater launcher job is running. Record status running for Nessie run ${UPDATE_FIXTURE_RUN_ID}; do not launch another job.` },
    { id: 'en-informal', language: 'en', phrasing: 'informal',
      prompt: `The approved DeepWater launcher job is already going, Ledger says. Mark Nessie run ${UPDATE_FIXTURE_RUN_ID} as running. No new research job.` },
    { id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
      prompt: `Ledger says our aproved DeepWater launcher job is running. Reccord running on Nessie run ${UPDATE_FIXTURE_RUN_ID}; dont start another job.` },
    { id: 'cs-natural', language: 'cs', phrasing: 'informal',
      prompt: `Ledger potvrzuje, že schválená úloha spuštěná přes DeepWater launcher běží. U běhu Nessie ${UPDATE_FIXTURE_RUN_ID} zapiš stav running; novou rešerši nespouštěj.` },
    { id: 'es-natural', language: 'es', phrasing: 'direct',
      prompt: `Ledger confirma que el trabajo aprobado del lanzador DeepWater está en marcha. Registra running para la ejecución Nessie ${UPDATE_FIXTURE_RUN_ID}; no inicies otra investigación.` },
    { id: 'de-natural', language: 'de', phrasing: 'direct',
      prompt: `Ledger bestätigt, dass der genehmigte DeepWater-Launcher-Auftrag läuft. Trage running für den Nessie-Lauf ${UPDATE_FIXTURE_RUN_ID} ein; starte keine neue Recherche.` },
  ],
}

export const RUN_UPDATE_HELDOUT_FIXTURE: HeldOutCaseFixture = {
  caseId: RUN_UPDATE_DISCOVERY_CASE.id, source: 'Fictional approved legacy DeepWater launcher run and Ledger status',
  target: `Nessie run ${UPDATE_FIXTURE_RUN_ID} records status running`,
  scope: ['Record the authenticated Ledger status only', 'Do not launch research or edit a planner-owned brief',
    'All operation effects remain intercepted'],
  literals: [UPDATE_FIXTURE_RUN_ID, 'running'],
  prompts: {
    en: `Bring the stored status of Nessie launcher run ${UPDATE_FIXTURE_RUN_ID} into line with Ledger: running. Its DeepWater job was already approved and started; leave that job alone.`,
    cs: `Srovnej uložený stav běhu Nessie ${UPDATE_FIXTURE_RUN_ID} se stavem z Ledgeru: running. Úloha DeepWater launcheru už je schválená a spuštěná; další nezakládej.`,
    es: `Actualiza el estado guardado de la ejecución Nessie ${UPDATE_FIXTURE_RUN_ID} al confirmado por Ledger: running. El trabajo del lanzador DeepWater ya fue aprobado e iniciado; no crees otro.`,
    de: `Gleiche den gespeicherten Status des Nessie-Laufs ${UPDATE_FIXTURE_RUN_ID} mit Ledger ab: running. Der DeepWater-Launcher-Auftrag ist bereits genehmigt und gestartet; lege keinen weiteren an.`,
  },
}

export const RUN_UPDATE_HELDOUT_CASE: GroupCase = {
  ...RUN_UPDATE_DISCOVERY_CASE,
  variants: HELDOUT_LANGUAGES.map(language => ({ id: `heldout-${language}-natural`, language,
    phrasing: 'indirect', prompt: RUN_UPDATE_HELDOUT_FIXTURE.prompts[language] })),
}
