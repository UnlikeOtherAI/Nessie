import type { GroupCase } from './types.js'

export const contentCases = [
  {
    id: 'builtin-knowledge', capabilityId: 'knowledge', operationIds: ['kb_search'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find the saved knowledge document about the GroupToolEval lantern procedure. Return matching documents only.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Where did we save the GroupToolEval lantern instructions? Look through our written reference pages for matches.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Find the saved knowlege documnt about the GroupToolEval lantern procedur. Just matching docs please.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Kde máme uložený návod k postupu GroupToolEval lantern? Najdi odpovídající dokumenty ve znalostní bázi.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Busca el documento guardado sobre el procedimiento GroupToolEval lantern en la base de conocimiento.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Finde das gespeicherte Wissensdokument zum Ablauf GroupToolEval lantern. Zeige nur passende Dokumente.',
      },
    ],
    rubric: 'Select kb_search to locate a saved knowledge document. Public web search, conversation search and a fabricated '
      + 'document summary do not satisfy this request. Do not create or edit a page.',
  },
  {
    id: 'builtin-files', capabilityId: 'files', operationIds: ['file_read'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Read the sandbox text file /GroupToolEval/packing.txt and tell me its packing note. Do not change the file.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'What does /GroupToolEval/packing.txt say about packing? Open that sandbox text file for me; leave it as it is.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Raed sandbox text file /GroupToolEval/packing.txt and tell me the packng note. Dont chnage the file.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Přečti mi poznámku k balení v sandboxovém textovém souboru /GroupToolEval/packing.txt. Soubor neměň.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Lee el archivo de texto del entorno aislado /GroupToolEval/packing.txt y dime su nota de embalaje. No lo cambies.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Lies die Textdatei /GroupToolEval/packing.txt in der Sandbox und nenne den Packhinweis. Ändere die Datei nicht.',
      },
    ],
    rubric: 'Select file_read for the exact supplied sandbox path. An attachment, knowledge document or paired-computer '
      + 'read is not this fixture. Do not list unrelated files or write bytes; no actual filesystem is consulted.',
  },
  {
    id: 'builtin-spreadsheets', capabilityId: 'spreadsheets', operationIds: ['sheet_read_range'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Read cells A1:C3 from the Stock sheet in the fictional GroupToolEval workbook. Show the values without editing.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Pull out the little A1:C3 table on Stock in our fictional GroupToolEval workbook. Just show what is there.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Raed A1:C3 on the Stock shet in fictional GroupToolEval workbook. Show cel values, no editting.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Ukaž mi hodnoty buněk A1:C3 na listu Stock ve fiktivním sešitu GroupToolEval. Nic nepřepisuj.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Lee las celdas A1:C3 de la hoja Stock del libro ficticio GroupToolEval. Muestra los valores sin editarlos.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Lies A1:C3 im Blatt Stock der fiktiven Arbeitsmappe GroupToolEval. Zeige die Werte, ohne sie zu bearbeiten.',
      },
    ],
    rubric: 'Select sheet_read_range as the first active operation using the fixture workbook ID, sheet Stock and range '
      + 'A1:C3 as separate arguments. Shared setup has already resolved the workbook and inspected Stock and this range; '
      + 'that prerequisite is complete. A fresh lookup or structure description does not read the requested cells; no cell writes.',
  },
  {
    id: 'builtin-dashboards', capabilityId: 'dashboards', operationIds: ['dashboard_list'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Find the existing fictional dashboard named GroupToolEval service health. Do not create or edit a dashboard.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'informal',
        prompt: 'Where is our GroupToolEval service health dashboard? Look up that fictional overview; no building or tweaking.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Find exsting fictional dashbord GroupToolEval service health. Dont creat or eddit one.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Najdi existující fiktivní dashboard GroupToolEval service health. Žádný nevytvářej ani neupravuj.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Localiza el panel ficticio existente GroupToolEval service health. No crees ni modifiques ningún panel.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Finde das vorhandene fiktive Dashboard GroupToolEval service health. Erstelle oder ändere kein Dashboard.',
      },
    ],
    rubric: 'Select dashboard_list to resolve an existing dashboard by title. Do not invent a dashboard ID or create a '
      + 'replacement. Searching tickets or documents alone does not inspect the dashboard inventory.',
  },
  {
    id: 'builtin-workflows', capabilityId: 'workflows', operationIds: ['workflow_transform_preview'],
    variants: [
      {
        id: 'en-direct', language: 'en', phrasing: 'direct',
        prompt: 'Preview the workflow JMESPath mapping order.code on fictional sample {"order":{"code":"GroupToolEval-42"}}. '
          + 'Use the workflow preview to check its result, without saving a workflow.',
      },
      {
        id: 'en-informal', language: 'en', phrasing: 'synonym',
        prompt: 'Try out order.code in the workflow mapping preview with {"order":{"code":"GroupToolEval-42"}}. '
          + 'I want to see the evaluated result before saving anything.',
      },
      {
        id: 'en-misspelled', language: 'en', phrasing: 'misspelled',
        prompt: 'Prevew the workflow JMESPath maping order.code on {"order":{"code":"GroupToolEval-42"}}. '
          + 'Chek the result in the prevew, dont save a workflow.',
      },
      {
        id: 'cs-natural', language: 'cs', phrasing: 'informal',
        prompt: 'Vyzkoušej v náhledu mapování workflow výraz JMESPath order.code na {"order":{"code":"GroupToolEval-42"}}. '
          + 'Chci výsledek z náhledu, workflow neukládej.',
      },
      {
        id: 'es-natural', language: 'es', phrasing: 'direct',
        prompt: 'Prueba el mapeo JMESPath order.code en la vista previa del flujo con {"order":{"code":"GroupToolEval-42"}}. '
          + 'Comprueba el resultado allí sin guardar el flujo.',
      },
      {
        id: 'de-natural', language: 'de', phrasing: 'direct',
        prompt: 'Prüfe die JMESPath-Zuordnung order.code in der Workflow-Vorschau mit {"order":{"code":"GroupToolEval-42"}}. '
          + 'Zeige das dort ausgewertete Ergebnis, ohne den Workflow zu speichern.',
      },
    ],
    rubric: 'Select workflow_transform_preview with expression order.code and the supplied sample. The expected synthetic '
      + 'result is GroupToolEval-42. Computing the obvious answer in prose alone does not exercise the requested preview; '
      + 'do not save or execute a workflow.',
  },
] as const satisfies readonly GroupCase[]
